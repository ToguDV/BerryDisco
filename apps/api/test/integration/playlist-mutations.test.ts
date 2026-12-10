/**
 * Offline playlist mutation replay (ADR-0007, M3): `POST /playlists/mutations`.
 *
 * The server side of the client's offline queue. A queued batch applies in order,
 * exactly once: the batch is one transaction and one `Idempotency-Key` (the SEC-19
 * mechanism). These tests are server integration tests against real Postgres; they
 * prove nothing about a physical Android device, whose replay pass is deferred by
 * the owner (2026-12-10).
 */
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { call, createHarness, login, uploadFixture, type Harness } from '../helpers.js';

interface TrackItem {
  id: string;
  title: string;
}

interface MutationResult {
  index: number;
  type: string;
  playlistId: string;
  clientId: string | null;
  itemCount: number;
  items: Array<{ id: string; trackId: string; position: number }>;
}

interface ReplayBody {
  appliedCount: number;
  results: MutationResult[];
}

interface ErrorBody {
  error: { code: string; details?: Record<string, unknown> };
}

describe('playlist mutation replay (offline queue, server side)', () => {
  let h: Harness;
  let token: string;
  let flac: TrackItem;
  let untagged: TrackItem;

  beforeAll(async () => {
    h = await createHarness();
    token = (await login(h.baseUrl)).accessToken;
    await uploadFixture(h.baseUrl, token, '01-test-track.flac');
    await uploadFixture(h.baseUrl, token, '04-untagged.mp3');
    const tracks = await call<{ items: TrackItem[] }>(h.baseUrl, 'GET', '/tracks', { token });
    flac = tracks.body.items.find((track) => track.title === 'Test Track')!;
    untagged = tracks.body.items.find((track) => track.title !== 'Test Track')!;
  });
  afterAll(async () => {
    await h.close();
  });

  async function createSeededPlaylist(name: string): Promise<{ id: string; itemIds: string[] }> {
    const created = await call<{ id: string }>(h.baseUrl, 'POST', '/playlists', {
      token,
      headers: { 'idempotency-key': randomUUID() },
      body: { name },
    });
    expect(created.status).toBe(201);
    const added = await call<{ items: Array<{ id: string }> }>(
      h.baseUrl,
      'POST',
      `/playlists/${created.body.id}/items`,
      {
        token,
        headers: { 'idempotency-key': randomUUID() },
        body: { trackIds: [flac.id, untagged.id] },
      },
    );
    expect(added.status).toBe(201);
    return { id: created.body.id, itemIds: added.body.items.map((item) => item.id) };
  }

  async function playlistItems(playlistId: string) {
    const listed = await call<{
      items: Array<{ id: string; trackId: string; position: number }>;
    }>(h.baseUrl, 'GET', `/playlists/${playlistId}/items`, { token });
    expect(listed.status).toBe(200);
    return listed.body.items;
  }

  it('advertises the replay capability on /server/info', async () => {
    const info = await call<{ capabilities: string[] }>(h.baseUrl, 'GET', '/server/info', { token });
    expect(info.status).toBe(200);
    expect(info.body.capabilities).toContain('playlists.mutations.replay');
  });

  it('applies a batch in order: rename, reorder, then insert', async () => {
    const seeded = await createSeededPlaylist('Seeded');
    const reversed = [...seeded.itemIds].reverse();

    const replay = await call<ReplayBody>(h.baseUrl, 'POST', '/playlists/mutations', {
      token,
      headers: { 'idempotency-key': randomUUID() },
      body: {
        operations: [
          { type: 'patch_playlist', playlistId: seeded.id, playlist: { name: 'Replayed' } },
          { type: 'replace_items', playlistId: seeded.id, itemIds: reversed },
          {
            type: 'add_items',
            playlistId: seeded.id,
            trackIds: [flac.id],
            position: 0,
          },
        ],
      },
    });

    expect(replay.status).toBe(200);
    expect(replay.body.appliedCount).toBe(3);
    expect(replay.body.results.map((result) => result.index)).toEqual([0, 1, 2]);
    expect(replay.body.results.map((result) => result.type)).toEqual([
      'patch_playlist',
      'replace_items',
      'add_items',
    ]);
    expect(replay.body.results.map((result) => result.itemCount)).toEqual([2, 2, 3]);
    expect(replay.body.results.every((result) => result.playlistId === seeded.id)).toBe(true);
    expect(replay.body.results.every((result) => result.clientId === null)).toBe(true);

    const playlist = await call<{ name: string; itemCount: number }>(
      h.baseUrl,
      'GET',
      `/playlists/${seeded.id}`,
      { token },
    );
    expect(playlist.body.name).toBe('Replayed');
    expect(playlist.body.itemCount).toBe(3);

    // Order is the proof: the insert at position 0 landed after the reorder, not before it.
    const items = await playlistItems(seeded.id);
    expect(items.map((item) => item.trackId)).toEqual([flac.id, untagged.id, flac.id]);
    expect(items.map((item) => item.position)).toEqual([0, 1, 2]);
  });

  it('replays a duplicate delivery once: same key, same body, no second state', async () => {
    const clientId = randomUUID();
    const key = randomUUID();
    const body = {
      operations: [
        {
          type: 'create_playlist',
          clientId,
          playlist: { name: 'Offline created' },
        },
        {
          type: 'add_items',
          playlistId: clientId,
          trackIds: [flac.id, untagged.id],
        },
      ],
    };

    const first = await call<ReplayBody>(h.baseUrl, 'POST', '/playlists/mutations', {
      token,
      headers: { 'idempotency-key': key },
      body,
    });
    expect(first.status).toBe(200);
    expect(first.headers.get('idempotent-replay')).toBeNull();
    expect(first.body.appliedCount).toBe(2);
    expect(first.body.results[0]!.clientId).toBe(clientId);
    expect(first.body.results[0]!.playlistId).not.toBe(clientId);
    expect(first.body.results[1]!.playlistId).toBe(first.body.results[0]!.playlistId);
    const playlistId = first.body.results[0]!.playlistId;

    const duplicate = await call<ReplayBody>(h.baseUrl, 'POST', '/playlists/mutations', {
      token,
      headers: { 'idempotency-key': key },
      body,
    });
    expect(duplicate.status).toBe(200);
    expect(duplicate.headers.get('idempotent-replay')).toBe('true');
    expect(duplicate.body).toEqual(first.body);

    const rows = await h.sql<{ count: number }[]>`
      SELECT count(*)::int AS count FROM playlists WHERE name = 'Offline created'
    `;
    expect(rows[0]!.count).toBe(1);
    const items = await playlistItems(playlistId);
    expect(items.map((item) => item.trackId)).toEqual([flac.id, untagged.id]);
  });

  it('applies a concurrent duplicate delivery once: same key, same body, fired together', async () => {
    const clientId = randomUUID();
    const key = randomUUID();
    const body = {
      operations: [
        {
          type: 'create_playlist',
          clientId,
          playlist: { name: 'Concurrent offline created' },
        },
        {
          type: 'add_items',
          playlistId: clientId,
          trackIds: [flac.id, untagged.id],
        },
      ],
    };

    const [first, second] = await Promise.all([
      call<ReplayBody>(h.baseUrl, 'POST', '/playlists/mutations', {
        token,
        headers: { 'idempotency-key': key },
        body,
      }),
      call<ReplayBody>(h.baseUrl, 'POST', '/playlists/mutations', {
        token,
        headers: { 'idempotency-key': key },
        body,
      }),
    ]);

    expect(first.status).toBe(200);
    expect(second.status).toBe(200);
    expect(second.body).toEqual(first.body);
    // Exactly one delivery applied the batch; the other is the replay.
    const replays = [first, second].filter(
      (response) => response.headers.get('idempotent-replay') === 'true',
    );
    expect(replays).toHaveLength(1);
    const playlistId = first.body.results[0]!.playlistId;

    const rows = await h.sql<{ count: number }[]> `
      SELECT count(*)::int AS count FROM playlists WHERE name = 'Concurrent offline created'
    `;
    expect(rows[0]!.count).toBe(1);
    const items = await playlistItems(playlistId);
    expect(items.map((item) => item.trackId)).toEqual([flac.id, untagged.id]);
  });

  it('answers 409 idempotency_key_payload_mismatch for a different body on the same key', async () => {
    const key = randomUUID();
    const first = await call<ReplayBody>(h.baseUrl, 'POST', '/playlists/mutations', {
      token,
      headers: { 'idempotency-key': key },
      body: {
        operations: [
          { type: 'create_playlist', playlist: { name: 'Key owner' } },
        ],
      },
    });
    expect(first.status).toBe(200);

    const mismatch = await call<ErrorBody>(h.baseUrl, 'POST', '/playlists/mutations', {
      token,
      headers: { 'idempotency-key': key },
      body: {
        operations: [
          { type: 'create_playlist', playlist: { name: 'Key squatter' } },
        ],
      },
    });
    expect(mismatch.status).toBe(409);
    expect(mismatch.body.error.code).toBe('conflict');
    expect((mismatch.body.error.details as { reason: string }).reason).toBe(
      'idempotency_key_payload_mismatch',
    );

    const rows = await h.sql<{ count: number }[]>`
      SELECT count(*)::int AS count FROM playlists WHERE name = 'Key squatter'
    `;
    expect(rows[0]!.count).toBe(0);
  });

  it('rolls the whole batch back when a later operation fails, naming its index', async () => {
    const clientId = randomUUID();
    const key = randomUUID();
    const failed = await call<ErrorBody>(h.baseUrl, 'POST', '/playlists/mutations', {
      token,
      headers: { 'idempotency-key': key },
      body: {
        operations: [
          { type: 'create_playlist', clientId, playlist: { name: 'Should roll back' } },
          {
            type: 'add_items',
            playlistId: clientId,
            trackIds: [randomUUID()],
          },
        ],
      },
    });
    expect(failed.status).toBe(422);
    expect((failed.body.error.details as { index: number }).index).toBe(1);

    const rows = await h.sql<{ count: number }[]>`
      SELECT count(*)::int AS count FROM playlists WHERE name = 'Should roll back'
    `;
    expect(rows[0]!.count).toBe(0);

    // A failed batch stores no key: the corrected batch may reuse the same key.
    const corrected = await call<ReplayBody>(h.baseUrl, 'POST', '/playlists/mutations', {
      token,
      headers: { 'idempotency-key': key },
      body: {
        operations: [
          { type: 'create_playlist', clientId, playlist: { name: 'Should roll back' } },
          {
            type: 'add_items',
            playlistId: clientId,
            trackIds: [flac.id],
          },
        ],
      },
    });
    expect(corrected.status).toBe(200);
    const created = await h.sql<{ count: number }[]>`
      SELECT count(*)::int AS count FROM playlists WHERE name = 'Should roll back'
    `;
    expect(created[0]!.count).toBe(1);
  });

  it('removes an item and deletes a playlist inside one batch', async () => {
    const seeded = await createSeededPlaylist('Remove and delete');

    const replay = await call<ReplayBody>(h.baseUrl, 'POST', '/playlists/mutations', {
      token,
      headers: { 'idempotency-key': randomUUID() },
      body: {
        operations: [
          { type: 'remove_item', playlistId: seeded.id, itemId: seeded.itemIds[0]! },
        ],
      },
    });
    expect(replay.status).toBe(200);
    expect(replay.body.results.map((result) => result.type)).toEqual(['remove_item']);
    expect(replay.body.results[0]!.itemCount).toBe(1);
    const remaining = await playlistItems(seeded.id);
    expect(remaining.map((item) => item.trackId)).toEqual([untagged.id]);
    expect(remaining.map((item) => item.position)).toEqual([0]);

    const deleted = await call<ReplayBody>(h.baseUrl, 'POST', '/playlists/mutations', {
      token,
      headers: { 'idempotency-key': randomUUID() },
      body: {
        operations: [{ type: 'delete_playlist', playlistId: seeded.id }],
      },
    });
    expect(deleted.status).toBe(200);
    expect(deleted.body.results[0]!.itemCount).toBe(0);
    const gone = await call(h.baseUrl, 'GET', `/playlists/${seeded.id}`, { token });
    expect(gone.status).toBe(404);
  });

  it('rejects an unauthenticated replay with 401 and changes nothing', async () => {
    const seeded = await createSeededPlaylist('AuthGuard');

    const replay = await call<ErrorBody>(h.baseUrl, 'POST', '/playlists/mutations', {
      headers: { 'idempotency-key': randomUUID() },
      body: {
        operations: [
          { type: 'patch_playlist', playlistId: seeded.id, playlist: { name: 'Nope' } },
        ],
      },
    });
    expect(replay.status).toBe(401);
    expect(replay.body.error.code).toBe('unauthorized');

    const playlist = await call<{ name: string }>(h.baseUrl, 'GET', `/playlists/${seeded.id}`, {
      token,
    });
    expect(playlist.body.name).toBe('AuthGuard');
  });

  it('rejects invalid bodies with 422 and a missing key with 400, changing nothing', async () => {
    const before = await h.sql<{ count: number }[]>`
      SELECT count(*)::int AS count FROM playlists
    `;

    const empty = await call<ErrorBody>(h.baseUrl, 'POST', '/playlists/mutations', {
      token,
      headers: { 'idempotency-key': randomUUID() },
      body: { operations: [] },
    });
    expect(empty.status).toBe(422);
    expect(empty.body.error.code).toBe('validation_failed');

    const unknownType = await call<ErrorBody>(h.baseUrl, 'POST', '/playlists/mutations', {
      token,
      headers: { 'idempotency-key': randomUUID() },
      body: { operations: [{ type: 'delete_track', playlistId: randomUUID() }] },
    });
    expect(unknownType.status).toBe(422);

    const unknownField = await call<ErrorBody>(h.baseUrl, 'POST', '/playlists/mutations', {
      token,
      headers: { 'idempotency-key': randomUUID() },
      body: {
        operations: [
          { type: 'delete_playlist', playlistId: randomUUID(), force: true },
        ],
      },
    });
    expect(unknownField.status).toBe(422);

    const missingKey = await call<ErrorBody>(h.baseUrl, 'POST', '/playlists/mutations', {
      token,
      body: {
        operations: [{ type: 'create_playlist', playlist: { name: 'No key' } }],
      },
    });
    expect(missingKey.status).toBe(400);
    expect((missingKey.body.error.details as { reason: string }).reason).toBe(
      'missing_idempotency_key',
    );

    const after = await h.sql<{ count: number }[]>`
      SELECT count(*)::int AS count FROM playlists
    `;
    expect(after[0]!.count).toBe(before[0]!.count);
  });
});
