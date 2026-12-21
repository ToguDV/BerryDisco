/**
 * docs/ARCHITECTURE.md §6: "A `done` row always carries the complete set (enforced by CHECK
 * constraints); a `failed` row records the attempts so far and is `source = 'none'` with
 * `analyzer_version = 'none'` and every feature/embedding column null".
 *
 * The structural snapshot excludes CHECK constraints (docs/qa/TESTING.md §3.3), so the snapshot
 * equality suite cannot catch a constraint that does not enforce the documented row shapes.
 * This suite inserts rows against a freshly migrated database and asserts the database itself
 * rejects every shape the document says it rejects, and accepts the two it says it accepts.
 *
 * PERSIST-A2 of the 2026-12-20 audit: `0006_track_features.sql`'s `done` check omitted `key`,
 * `scale` and `valence`, and nothing constrained a `failed` row's source, analyzer_version or
 * cleared feature columns; `0010_audit_albums_index.sql` (same audit) replaces the `done` check
 * and adds `track_features_failed_shape_check`.
 */
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { createSql, type Sql } from './client.js';
import { migrate } from './migrate.js';

const TEST_DATABASE_URL =
  process.env.TEST_DATABASE_URL ??
  process.env.DATABASE_URL ??
  'postgres://berrydisco:test@localhost:55432/berrydisco_test';

/** Its own database, reset and migrated here, like `migrate.test.ts` and the snapshot suite. */
const CONSTRAINTS_TEST_DATABASE = 'berrydisco_track_features_test';

function databaseUrl(name: string): string {
  const url = new URL(TEST_DATABASE_URL);
  url.pathname = `/${name}`;
  return url.toString();
}

const TEST_URL = databaseUrl(CONSTRAINTS_TEST_DATABASE);

let sql: Sql;

async function ensureDatabase(): Promise<void> {
  const admin = createSql(databaseUrl('postgres'), { max: 1, applicationName: 'berrydisco-tests' });
  try {
    const existing = await admin<{ exists: boolean }[]>`
      SELECT EXISTS (SELECT 1 FROM pg_database WHERE datname = ${CONSTRAINTS_TEST_DATABASE}) AS exists
    `;
    if (!existing[0]?.exists) {
      await admin.unsafe(`CREATE DATABASE ${CONSTRAINTS_TEST_DATABASE}`);
    }
  } finally {
    await admin.end({ timeout: 5 });
  }
}

async function dropDatabase(): Promise<void> {
  const admin = createSql(databaseUrl('postgres'), { max: 1, applicationName: 'berrydisco-tests' });
  try {
    await admin.unsafe(`DROP DATABASE IF EXISTS ${CONSTRAINTS_TEST_DATABASE} WITH (FORCE)`);
  } finally {
    await admin.end({ timeout: 5 });
  }
}

/** A track to hang a `track_features` row on: the row's only NOT NULL foreign key. */
async function seedTrack(): Promise<string> {
  const artistId = randomUUID();
  const albumId = randomUUID();
  const trackId = randomUUID();
  await sql`INSERT INTO artists (id, name, name_key, sort_name) VALUES (${artistId}, 'A', 'a', 'A')`;
  await sql`
    INSERT INTO albums (id, album_artist_id, title, title_key)
    VALUES (${albumId}, ${artistId}, 'T', 't')
  `;
  await sql`
    INSERT INTO tracks (
      id, album_id, title, title_key, codec, container, bitrate_mode, metadata_confidence,
      file_path, sha256, file_size
    ) VALUES (
      ${trackId}, ${albumId}, 'T', 't', 'flac', 'flac', 'vbr', 'high',
      ${`a/${trackId}.flac`}, ${trackId.replace(/-/g, '')}, 1024
    )
  `;
  return trackId;
}

const embedding = (): number[] => new Array<number>(512).fill(0.1);

function checkViolation(error: unknown): boolean {
  return (error as { code?: string }).code === '23514';
}

beforeAll(async () => {
  await ensureDatabase();
  sql = createSql(TEST_URL, { max: 1, applicationName: 'berrydisco-track-features-tests' });
  await sql.unsafe('DROP SCHEMA IF EXISTS public CASCADE');
  await sql.unsafe('CREATE SCHEMA public');
  await migrate(sql);
});

beforeEach(async () => {
  await sql`DELETE FROM track_features`;
  await sql`DELETE FROM tracks`;
  await sql`DELETE FROM albums`;
  await sql`DELETE FROM artists`;
});

afterAll(async () => {
  if (sql) await sql.end({ timeout: 5 });
  await dropDatabase();
});

describe('track_features row invariants (ARCHITECTURE §6)', () => {
  it('accepts a complete done row', async () => {
    const trackId = await seedTrack();
    await sql`
      INSERT INTO track_features (
        track_id, status, bpm, key, scale, energy, valence, loudness, danceability, embedding,
        source, analyzer_version
      ) VALUES (
        ${trackId}, 'done', 120, 'C', 'major', 0.5, 0.5, -12, 0.5, ${embedding()},
        'essentia', 'essentia.js-0.1.3+window20s'
      )
    `;
    const rows = await sql<{ status: string }[]>`
      SELECT status FROM track_features WHERE track_id = ${trackId}
    `;
    expect(rows).toEqual([{ status: 'done' }]);
  });

  it('rejects a done row missing key, scale and valence', async () => {
    const trackId = await seedTrack();
    await expect(
      sql`
        INSERT INTO track_features (
          track_id, status, bpm, energy, loudness, danceability, embedding,
          source, analyzer_version
        ) VALUES (
          ${trackId}, 'done', 120, 0.5, -12, 0.5, ${embedding()},
          'essentia', 'essentia.js-0.1.3+window20s'
        )
      `,
    ).rejects.toSatisfy(checkViolation);
  });

  it('rejects a failed row that keeps a source or an analyzer_version other than none', async () => {
    const trackId = await seedTrack();
    await expect(
      sql`
        INSERT INTO track_features (
          track_id, status, source, analyzer_version, error
        ) VALUES (${trackId}, 'failed', 'essentia', 'essentia.js-0.1.3+window20s', 'boom')
      `,
    ).rejects.toSatisfy(checkViolation);
    await expect(
      sql`
        INSERT INTO track_features (
          track_id, status, source, analyzer_version, error
        ) VALUES (${trackId}, 'failed', 'none', 'essentia.js-0.1.3+window20s', 'boom')
      `,
    ).rejects.toSatisfy(checkViolation);
  });

  it('rejects a failed row that keeps a feature value from a previous analysis', async () => {
    const trackId = await seedTrack();
    await expect(
      sql`
        INSERT INTO track_features (
          track_id, status, bpm, source, analyzer_version, error
        ) VALUES (${trackId}, 'failed', 120, 'none', 'none', 'boom')
      `,
    ).rejects.toSatisfy(checkViolation);
  });

  it('accepts a failed row with no analysis values and a recorded error', async () => {
    const trackId = await seedTrack();
    await sql`
      INSERT INTO track_features (
        track_id, status, source, analyzer_version, error, attempts
      ) VALUES (${trackId}, 'failed', 'none', 'none', 'decoder exited 1', 3)
    `;
    const rows = await sql<{ status: string; source: string }[]>`
      SELECT status, source FROM track_features WHERE track_id = ${trackId}
    `;
    expect(rows).toEqual([{ status: 'failed', source: 'none' }]);
  });
});
