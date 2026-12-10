/**
 * Playlist positions are a read-modify-write (`count(*)`, then `INSERT` at that position; or a
 * `±1` shift on remove/reorder) and `playlist_items` has no unique constraint on
 * `(playlist_id, position)`. Without the `FOR UPDATE` in `requirePlaylistRow` two concurrent
 * writers read the same count and produce two items at the same position, which survives until
 * the next reorder. This test holds the row lock the way a first writer does and proves the
 * second writer waits for it instead of racing.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { createSql, uuidv7, type Sql } from '@berrydisco/db';
import { openTestDatabase, resetDatabase, TEST_DATABASE_URL } from '@berrydisco/test-utils';
import { addPlaylistItems } from '../../src/repositories/playlists.js';

function deferred(): { promise: Promise<void>; resolve: () => void } {
  let resolve!: () => void;
  const promise = new Promise<void>((done) => {
    resolve = done;
  });
  return { promise, resolve };
}

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

let sql: Sql;

async function seedTracks(count: number): Promise<string[]> {
  const artistId = uuidv7();
  const albumId = uuidv7();
  await sql`
    INSERT INTO artists (id, name, name_key, sort_name)
    VALUES (${artistId}, 'Race Artist', 'race artist', 'Race Artist')
  `;
  await sql`
    INSERT INTO albums (id, album_artist_id, title, title_key)
    VALUES (${albumId}, ${artistId}, 'Race Album', 'race album')
  `;
  const ids: string[] = [];
  for (let index = 0; index < count; index += 1) {
    const id = uuidv7();
    ids.push(id);
    await sql`
      INSERT INTO tracks (
        id, album_id, title, title_key, codec, container, bitrate_mode,
        metadata_confidence, file_path, sha256, file_size
      ) VALUES (
        ${id}, ${albumId}, ${`Race ${index}`}, ${`race ${index}`}, 'flac', 'flac', 'vbr',
        'high', ${`/library/race-${index}.flac`}, ${`sha-race-${index}`}, 1024
      )
    `;
  }
  return ids;
}

beforeAll(async () => {
  sql = await openTestDatabase();
});

beforeEach(async () => {
  await resetDatabase(sql);
});

afterAll(async () => {
  await sql.end({ timeout: 5 });
});

describe('playlist item positions', () => {
  it('serialises a second add on the playlist row instead of duplicating a position', async () => {
    const playlistId = uuidv7();
    await sql`INSERT INTO playlists (id, name) VALUES (${playlistId}, 'Race')`;
    const tracks = await seedTracks(2);
    const first = tracks[0]!;
    const second = tracks[1]!;

    const writerA = createSql(TEST_DATABASE_URL, { max: 1, applicationName: 'berrydisco-lock-a' });
    const writerB = createSql(TEST_DATABASE_URL, { max: 1, applicationName: 'berrydisco-lock-b' });
    const locked = deferred();
    const release = deferred();
    let holding: Promise<unknown> | undefined;

    try {
      // Writer A is a concurrent add caught between its lock and its commit.
      holding = writerA.begin(async (tx) => {
        await tx`SELECT id FROM playlists WHERE id = ${playlistId} FOR UPDATE`;
        await tx`
          INSERT INTO playlist_items (id, playlist_id, track_id, position)
          VALUES (${uuidv7()}, ${playlistId}, ${first}, 0)
        `;
        locked.resolve();
        await release.promise;
      });
      await locked.promise;

      const adding = addPlaylistItems(writerB, playlistId, { trackIds: [second] });
      let settled = false;
      void adding.then(
        () => {
          settled = true;
        },
        () => {
          settled = true;
        },
      );
      await sleep(400);
      // Before the fix this resolved: the plain SELECT did not wait, so B read count = 0 and
      // inserted a second item at position 0.
      expect(settled).toBe(false);

      release.resolve();
      await holding;
      const result = await adding;
      expect(result.itemCount).toBe(2);

      const positions = await sql<{ position: number }[]>`
        SELECT position FROM playlist_items WHERE playlist_id = ${playlistId} ORDER BY position
      `;
      expect(positions.map((row) => row.position)).toEqual([0, 1]);
    } finally {
      release.resolve();
      await holding?.catch(() => undefined);
      await writerA.end({ timeout: 5 });
      await writerB.end({ timeout: 5 });
    }
  });
});
