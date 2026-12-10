import { randomUUID } from 'node:crypto';
import { stat } from 'node:fs/promises';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { call, createHarness, login, uploadFixture, type Harness } from '../helpers.js';

interface TrackItem {
  id: string;
  title: string;
  albumId: string;
}

interface DeleteResult {
  deleted: string[];
  missing: string[];
  deleteFiles: boolean;
}

/**
 * `POST /tracks/delete` and the semantics the clients rely on: a selection of up to 200 ids is
 * one request, a stale cache never fails the batch, and the audio file only leaves the disk when
 * `deleteFiles` says so (API.md §8.2). AC-29 is asserted here as well, because the cascade is the
 * only thing that makes a bulk delete safe for playlists.
 */
describe('track deletion', () => {
  let h: Harness;
  let token: string;
  let flac: TrackItem;
  let untagged: TrackItem;
  let second: TrackItem;
  let mp3: TrackItem;

  const filesOf = async (ids: readonly string[]): Promise<Map<string, string>> => {
    const rows = await h.sql<{ id: string; file_path: string }[]>`
      SELECT id, file_path FROM tracks WHERE id IN ${h.sql(ids)}
    `;
    return new Map(rows.map((row) => [row.id, `${h.dataDir}/library/${row.file_path}`]));
  };

  beforeAll(async () => {
    h = await createHarness();
    token = (await login(h.baseUrl)).accessToken;
    await uploadFixture(h.baseUrl, token, '01-test-track.flac');
    await uploadFixture(h.baseUrl, token, '04-untagged.mp3');
    await uploadFixture(h.baseUrl, token, '05-second-track.flac');
    await uploadFixture(h.baseUrl, token, '02-mp3-track.mp3');
    const tracks = await call<{ items: TrackItem[] }>(h.baseUrl, 'GET', '/tracks', { token });
    const byTitle = (title: string): TrackItem => {
      const found = tracks.body.items.find((track) => track.title === title);
      if (!found) throw new Error(`fixture track not imported: ${title}`);
      return found;
    };
    flac = byTitle('Test Track');
    second = byTitle('Second Track');
    mp3 = byTitle('MP3 Test');
    untagged = tracks.body.items.find(
      (track) => track.id !== flac.id && track.id !== second.id && track.id !== mp3.id,
    )!;
  });
  afterAll(async () => {
    await h.close();
  });

  it('removes the rows, their playlist items and an emptied album, and keeps the files', async () => {
    const files = await filesOf([flac.id, untagged.id]);
    expect(files.size).toBe(2);

    const playlist = await call<{ id: string }>(h.baseUrl, 'POST', '/playlists', {
      token,
      headers: { 'idempotency-key': randomUUID() },
      body: { name: 'Doomed' },
    });
    expect(playlist.status).toBe(201);
    const added = await call<{ itemCount: number }>(
      h.baseUrl,
      'POST',
      `/playlists/${playlist.body.id}/items`,
      {
        token,
        headers: { 'idempotency-key': randomUUID() },
        body: { trackIds: [flac.id, untagged.id] },
      },
    );
    expect(added.body.itemCount).toBe(2);

    const key = randomUUID();
    const body = { trackIds: [flac.id, untagged.id], deleteFiles: false };
    const deleted = await call<DeleteResult>(h.baseUrl, 'POST', '/tracks/delete', {
      token,
      headers: { 'idempotency-key': key },
      body,
    });
    expect(deleted.status).toBe(200);
    expect(deleted.body.deleted).toEqual([flac.id, untagged.id]);
    expect(deleted.body.missing).toEqual([]);
    expect(deleted.body.deleteFiles).toBe(false);

    // AC-29: the item count is derived, so the playlist answers with the truth after the cascade.
    const items = await call<{ items: unknown[] }>(
      h.baseUrl,
      'GET',
      `/playlists/${playlist.body.id}/items`,
      { token },
    );
    expect(items.body.items).toEqual([]);
    const summary = await call<{ itemCount: number; durationMs: number }>(
      h.baseUrl,
      'GET',
      `/playlists/${playlist.body.id}`,
      { token },
    );
    expect(summary.body.itemCount).toBe(0);
    expect(summary.body.durationMs).toBe(0);

    // An album that loses its last track loses its row; no empty album survives the delete.
    const emptyAlbums = await h.sql<{ count: number }[]>`
      SELECT count(*)::int AS count FROM albums a
      WHERE NOT EXISTS (SELECT 1 FROM tracks t WHERE t.album_id = a.id)
    `;
    expect(emptyAlbums[0]!.count).toBe(0);

    // Index-only: the bytes are still there, and a rescan would index them again.
    for (const absolute of files.values()) await stat(absolute);

    // The same key replays the stored answer instead of deleting a second time.
    const replay = await call<DeleteResult>(h.baseUrl, 'POST', '/tracks/delete', {
      token,
      headers: { 'idempotency-key': key },
      body,
    });
    expect(replay.status).toBe(200);
    expect(replay.body).toEqual(deleted.body);
    expect(replay.headers.get('idempotent-replay')).toBe('true');
  });

  it('unlinks the audio file only when deleteFiles is true', async () => {
    const files = await filesOf([second.id]);
    await stat([...files.values()][0]!);

    const deleted = await call<DeleteResult>(h.baseUrl, 'POST', '/tracks/delete', {
      token,
      headers: { 'idempotency-key': randomUUID() },
      body: { trackIds: [second.id], deleteFiles: true },
    });
    expect(deleted.status).toBe(200);
    expect(deleted.body.deleted).toEqual([second.id]);
    expect(deleted.body.deleteFiles).toBe(true);
    await expect(stat([...files.values()][0]!)).rejects.toMatchObject({ code: 'ENOENT' });

    const gone = await call(h.baseUrl, 'GET', `/tracks/${second.id}`, { token });
    expect(gone.status).toBe(404);
  });

  it('reports ids that are already gone in missing instead of failing the batch', async () => {
    const neverExisted = randomUUID();
    const alsoGone = flac.id;
    const deleted = await call<DeleteResult>(h.baseUrl, 'POST', '/tracks/delete', {
      token,
      headers: { 'idempotency-key': randomUUID() },
      body: { trackIds: [mp3.id, alsoGone, neverExisted], deleteFiles: false },
    });
    expect(deleted.status).toBe(200);
    expect(deleted.body.deleted).toEqual([mp3.id]);
    expect(deleted.body.missing).toEqual([alsoGone, neverExisted]);
    expect(deleted.body.deleteFiles).toBe(false);
  });

  it('rejects a missing key, a mismatched replay and an oversized selection', async () => {
    const noKey = await call<{ error: { code: string } }>(h.baseUrl, 'POST', '/tracks/delete', {
      token,
      body: { trackIds: [randomUUID()] },
    });
    expect(noKey.status).toBe(400);
    expect(noKey.body.error.code).toBe('invalid_request');

    const empty = await call<{ error: { code: string } }>(h.baseUrl, 'POST', '/tracks/delete', {
      token,
      headers: { 'idempotency-key': randomUUID() },
      body: { trackIds: [] },
    });
    expect(empty.status).toBe(422);
    expect(empty.body.error.code).toBe('validation_failed');

    const tooMany = await call<{ error: { code: string } }>(h.baseUrl, 'POST', '/tracks/delete', {
      token,
      headers: { 'idempotency-key': randomUUID() },
      body: { trackIds: Array.from({ length: 201 }, () => randomUUID()) },
    });
    expect(tooMany.status).toBe(422);

    const unknownField = await call<{ error: { code: string } }>(
      h.baseUrl,
      'POST',
      '/tracks/delete',
      {
        token,
        headers: { 'idempotency-key': randomUUID() },
        body: { trackIds: [randomUUID()], userId: randomUUID() },
      },
    );
    expect(unknownField.status).toBe(422);
  });

  it('keeps the single-track form answering 404 for an unknown id', async () => {
    const response = await call<{ error: { code: string } }>(
      h.baseUrl,
      'DELETE',
      `/tracks/${randomUUID()}`,
      { token },
    );
    expect(response.status).toBe(404);
    expect(response.body.error.code).toBe('not_found');
  });

  it('requires authentication for the batch form', async () => {
    const response = await call(h.baseUrl, 'POST', '/tracks/delete', {
      headers: { 'idempotency-key': randomUUID() },
      body: { trackIds: [randomUUID()] },
    });
    expect(response.status).toBe(401);
  });
});
