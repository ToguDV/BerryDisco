/**
 * A16: a real `import.scan` ANALYZEs each bulk table exactly once when it imports a row,
 * and issues no ANALYZE on a no-op rescan. The recording wrapper delegates every statement
 * to the live test database; only `unsafe` calls (the ANALYZE path) are captured.
 */
import { copyFile, mkdir, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import type { Sql } from '@berrydisco/db';
import {
  fixture,
  makeTestConfig,
  openTestDatabase,
  resetDatabase,
  seedAdmin,
} from '@berrydisco/test-utils';
import { BULK_TABLES, scanLibrary, type WorkerContext } from '../../src/import.js';

const silentLogger = { info: () => undefined, warn: () => undefined, error: () => undefined };
const AUDIO = '01-test-track.flac';

let sql: Sql;
let ctx: WorkerContext;
let cleanupDataDir: () => Promise<void>;
const statements: string[] = [];

function recordingSql(real: Sql): Sql {
  const wrapped = ((strings: TemplateStringsArray, ...values: unknown[]) =>
    (real as unknown as (...args: unknown[]) => unknown)(strings, ...values)) as unknown as Sql;
  return new Proxy(wrapped, {
    get(target, prop, receiver) {
      if (prop === 'unsafe') {
        return async (query: string, ...args: unknown[]) => {
          statements.push(query);
          return (real.unsafe as (...a: unknown[]) => unknown)(query, ...args);
        };
      }
      const value = Reflect.get(real, prop, receiver);
      return typeof value === 'function' ? value.bind(real) : value;
    },
    apply(_target, _thisArg, args) {
      return (real as unknown as (...a: unknown[]) => unknown)(...args);
    },
  }) as Sql;
}

beforeAll(async () => {
  const testConfig = await makeTestConfig();
  cleanupDataDir = testConfig.cleanup;
  sql = await openTestDatabase();
  ctx = {
    sql: recordingSql(sql),
    config: testConfig.config,
    libraryRoot: join(testConfig.dataDir, 'library'),
    derivedRoot: join(testConfig.dataDir, 'derived'),
    inboxRoot: join(testConfig.dataDir, 'inbox'),
    logger: silentLogger,
  };
  await mkdir(ctx.libraryRoot, { recursive: true });
});

afterAll(async () => {
  await sql.end({ timeout: 5 });
  await cleanupDataDir();
});

beforeEach(async () => {
  await resetDatabase(sql);
  await seedAdmin(sql, ctx.config);
  await rm(ctx.libraryRoot, { recursive: true, force: true });
  await mkdir(ctx.libraryRoot, { recursive: true });
  statements.length = 0;
});

describe('import.scan ANALYZE (A16)', () => {
  it('ANALYZEs each bulk table once on a real scan and not on a no-op rescan', async () => {
    await copyFile(fixture(AUDIO), join(ctx.libraryRoot, AUDIO));

    const first = await scanLibrary(ctx);
    expect(first.imported).toBe(1);
    expect(statements).toEqual(BULK_TABLES.map((table) => `ANALYZE ${table}`));

    statements.length = 0;
    const second = await scanLibrary(ctx);
    expect(second).toMatchObject({ imported: 0, skipped: 1, removed: 0 });
    expect(statements).toEqual([]);
  });

  it('clears track and album metadata_enrichments rows when a rescan removes them', async () => {
    await copyFile(fixture(AUDIO), join(ctx.libraryRoot, AUDIO));
    const first = await scanLibrary(ctx);
    expect(first.imported).toBe(1);

    const rows = await sql<{ track_id: string; album_id: string; artist_id: string }[]>`
      SELECT t.id AS track_id, t.album_id, al.album_artist_id AS artist_id
      FROM tracks t JOIN albums al ON al.id = t.album_id
      LIMIT 1
    `;
    const { track_id: trackId, album_id: albumId, artist_id: artistId } = rows[0]!;
    const enrichments = [
      ['artist', artistId],
      ['album', albumId],
      ['track', trackId],
    ] as const;
    for (const [entityType, entityId] of enrichments) {
      await sql`
        INSERT INTO metadata_enrichments
          (entity_type, entity_id, source, musicbrainz_id, payload)
        VALUES (
          ${entityType}, ${entityId}, 'musicbrainz', '11111111-1111-8111-8111-111111111111',
          ${sql.json({ source: 'musicbrainz' })}
        )
      `;
      await sql`
        INSERT INTO metadata_enrichment_attempts (entity_type, entity_id, outcome)
        VALUES (${entityType}, ${entityId}, 'not_found')
      `;
    }

    await rm(join(ctx.libraryRoot, AUDIO));
    statements.length = 0;
    const removed = await scanLibrary(ctx);
    expect(removed).toMatchObject({ imported: 0, skipped: 0, removed: 1 });
    expect(statements).toEqual(BULK_TABLES.map((table) => `ANALYZE ${table}`));

    const remaining = await sql<{ entity_type: string; entity_id: string }[]>`
      SELECT entity_type, entity_id FROM metadata_enrichments
    `;
    expect(remaining).toEqual([{ entity_type: 'artist', entity_id: artistId }]);
    const remainingAttempts = await sql<{ entity_type: string; entity_id: string }[]>`
      SELECT entity_type, entity_id FROM metadata_enrichment_attempts
    `;
    expect(remainingAttempts).toEqual([{ entity_type: 'artist', entity_id: artistId }]);
    expect((await sql<{ count: number }[]>`SELECT count(*)::int AS count FROM albums`)[0]!.count).toBe(0);
  });
});
