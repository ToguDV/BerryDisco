import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { call, createHarness, login, uploadFixture, type Harness } from '../helpers.js';

interface TrackItem {
  id: string;
  title: string;
  genreId: string | null;
}

describe('playlists and smart collections', () => {
  let h: Harness;
  let token: string;
  let flac: TrackItem;
  let untagged: TrackItem;
  let technoId: string;

  beforeAll(async () => {
    h = await createHarness();
    token = (await login(h.baseUrl)).accessToken;
    await uploadFixture(h.baseUrl, token, '01-test-track.flac');
    await uploadFixture(h.baseUrl, token, '04-untagged.mp3');
    const tracks = await call<{ items: TrackItem[] }>(h.baseUrl, 'GET', '/tracks', { token });
    flac = tracks.body.items.find((track) => track.title === 'Test Track')!;
    untagged = tracks.body.items.find((track) => track.title !== 'Test Track')!;
    const genres = await call<{ items: Array<{ id: string; slug: string }> }>(
      h.baseUrl,
      'GET',
      '/genres',
      { token },
    );
    technoId = genres.body.items.find((genre) => genre.slug === 'techno')!.id;
  });
  afterAll(async () => {
    await h.close();
  });

  it('creates a manual playlist idempotently and reorders it', async () => {
    const key = randomUUID();
    const body = { name: 'Manual', description: 'test' };
    const created = await call<{ id: string; itemCount: number }>(h.baseUrl, 'POST', '/playlists', {
      token,
      headers: { 'idempotency-key': key },
      body,
    });
    expect(created.status).toBe(201);
    const replay = await call<{ id: string }>(h.baseUrl, 'POST', '/playlists', {
      token,
      headers: { 'idempotency-key': key },
      body,
    });
    expect(replay.status).toBe(201);
    expect(replay.body.id).toBe(created.body.id);
    expect(replay.headers.get('idempotent-replay')).toBe('true');

    const mismatch = await call<{ error: { code: string } }>(h.baseUrl, 'POST', '/playlists', {
      token,
      headers: { 'idempotency-key': key },
      body: { name: 'Different' },
    });
    expect(mismatch.status).toBe(409);
    expect(mismatch.body.error.code).toBe('conflict');

    const playlistId = created.body.id;
    const added = await call<{ items: Array<{ id: string }>; itemCount: number }>(
      h.baseUrl,
      'POST',
      `/playlists/${playlistId}/items`,
      {
        token,
        headers: { 'idempotency-key': randomUUID() },
        body: { trackIds: [flac.id, untagged.id] },
      },
    );
    expect(added.status).toBe(201);
    expect(added.body.itemCount).toBe(2);

    const listed = await call<{ items: Array<{ id: string; position: number; track: { title: string } }> }>(
      h.baseUrl,
      'GET',
      `/playlists/${playlistId}/items`,
      { token },
    );
    expect(listed.body.items.map((item) => item.track.title)).toEqual([
      'Test Track',
      listed.body.items[1]!.track.title,
    ]);
    expect(listed.body.items.map((item) => item.position)).toEqual([0, 1]);

    const reversed = listed.body.items.map((item) => item.id).reverse();
    const reordered = await call<{ items: Array<{ id: string; position: number }> }>(
      h.baseUrl,
      'PATCH',
      `/playlists/${playlistId}/items`,
      { token, body: { itemIds: reversed } },
    );
    expect(reordered.status).toBe(200);
    expect(reordered.body.items.map((item) => item.id)).toEqual(reversed);
    expect(reordered.body.items.map((item) => item.position)).toEqual([0, 1]);

    const removed = await call(h.baseUrl, 'DELETE', `/playlists/${playlistId}/items/${reversed[0]}`, {
      token,
    });
    expect(removed.status).toBe(204);
    const afterRemove = await call<{ items: Array<{ position: number }> }>(
      h.baseUrl,
      'GET',
      `/playlists/${playlistId}/items`,
      { token },
    );
    expect(afterRemove.body.items).toHaveLength(1);
    expect(afterRemove.body.items[0]!.position).toBe(0);

    const playlist = await call<{ itemCount: number; durationMs: number }>(
      h.baseUrl,
      'GET',
      `/playlists/${playlistId}`,
      { token },
    );
    expect(playlist.body.itemCount).toBe(1);
    expect(playlist.body.durationMs).toBeGreaterThan(0);
  });

  it('evaluates smart playlists on read and after edits', async () => {
    const created = await call<{ id: string; itemCount: number }>(
      h.baseUrl,
      'POST',
      '/playlists',
      {
        token,
        headers: { 'idempotency-key': randomUUID() },
        body: {
          name: 'Techno 2020',
          isSmart: true,
          rules: {
            all: [
              { field: 'year', op: 'gte', value: 2020 },
              { field: 'genre', op: 'eq', value: 'techno' },
            ],
          },
        },
      },
    );
    expect(created.status).toBe(201);
    expect(created.body.itemCount).toBe(1);

    const items = await call<{ items: Array<{ id: string; track: { title: string } }> }>(
      h.baseUrl,
      'GET',
      `/playlists/${created.body.id}/items`,
      { token },
    );
    expect(items.body.items.map((item) => item.track.title)).toEqual(['Test Track']);
    const itemId = items.body.items[0]!.id;
    const remove = await call<{ error: { details: { reason: string } } }>(
      h.baseUrl,
      'DELETE',
      `/playlists/${created.body.id}/items/${itemId}`,
      { token },
    );
    expect(remove.status).toBe(409);
    expect(remove.body.error.details.reason).toBe('smart_playlist_read_only');

    const mutation = await call<{ error: { code: string } }>(
      h.baseUrl,
      'POST',
      `/playlists/${created.body.id}/items`,
      {
        token,
        headers: { 'idempotency-key': randomUUID() },
        body: { trackIds: [flac.id] },
      },
    );
    expect(mutation.status).toBe(409);

    const patched = await call(h.baseUrl, 'PATCH', `/tracks/${flac.id}`, {
      token,
      body: { year: 1990, genreId: technoId },
    });
    expect(patched.status).toBe(200);
    const after = await call<{ items: unknown[] }>(
      h.baseUrl,
      'GET',
      `/playlists/${created.body.id}/items`,
      { token },
    );
    expect(after.body.items).toHaveLength(0);
    const playlist = await call<{ itemCount: number }>(
      h.baseUrl,
      'GET',
      `/playlists/${created.body.id}`,
      { token },
    );
    expect(playlist.body.itemCount).toBe(0);
  });

  it('supports in, contains, withinDays and metadataConfidence rules', async () => {
    const cases: Array<{ name: string; rules: unknown; expected: number }> = [
      {
        name: 'Genre in',
        rules: { all: [{ field: 'genre', op: 'in', value: ['techno', 'ambient'] }] },
        expected: 1,
      },
      {
        name: 'Album contains',
        rules: { all: [{ field: 'album', op: 'contains', value: 'Test' }] },
        expected: 1,
      },
      {
        name: 'Added recently',
        rules: { all: [{ field: 'addedAt', op: 'withinDays', value: 1 }] },
        expected: 2,
      },
      {
        name: 'Needs review rule',
        rules: { all: [{ field: 'metadataConfidence', op: 'eq', value: 'low' }] },
        expected: 1,
      },
      {
        name: 'Artist contains',
        rules: { all: [{ field: 'artist', op: 'contains', value: 'Test' }] },
        expected: 1,
      },
    ];
    for (const item of cases) {
      const created = await call<{ id: string; itemCount: number }>(h.baseUrl, 'POST', '/playlists', {
        token,
        headers: { 'idempotency-key': randomUUID() },
        body: { name: item.name, isSmart: true, rules: item.rules },
      });
      expect(created.status).toBe(201);
      expect(created.body.itemCount).toBe(item.expected);
    }
  });

  it('rejects invalid rules with a field path', async () => {
    const response = await call<{ error: { code: string; details: { fields: unknown[] } } }>(
      h.baseUrl,
      'POST',
      '/playlists',
      {
        token,
        headers: { 'idempotency-key': randomUUID() },
        body: {
          name: 'Broken',
          isSmart: true,
          rules: { all: [{ field: 'genre', op: 'gt', value: 1 }] },
        },
      },
    );
    expect(response.status).toBe(422);
    expect(response.body.error.code).toBe('validation_failed');
    expect(response.body.error.details.fields.length).toBeGreaterThan(0);
  });

  it('removes a deleted track from every playlist and recalculates counts', async () => {
    const ids: string[] = [];
    for (let i = 0; i < 3; i += 1) {
      const created = await call<{ id: string }>(h.baseUrl, 'POST', '/playlists', {
        token,
        headers: { 'idempotency-key': randomUUID() },
        body: { name: `Contains ${i}` },
      });
      ids.push(created.body.id);
      await call(h.baseUrl, 'POST', `/playlists/${created.body.id}/items`, {
        token,
        headers: { 'idempotency-key': randomUUID() },
        body: { trackIds: [untagged.id] },
      });
    }
    const deleted = await call(h.baseUrl, 'DELETE', `/tracks/${untagged.id}`, { token });
    expect(deleted.status).toBe(204);
    for (const id of ids) {
      const playlist = await call<{ itemCount: number; durationMs: number }>(
        h.baseUrl,
        'GET',
        `/playlists/${id}`,
        { token },
      );
      expect(playlist.body.itemCount).toBe(0);
      expect(playlist.body.durationMs).toBe(0);
    }
  });
});
