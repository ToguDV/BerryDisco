/**
 * `tags.write` reaper cadence (ADR-0015 §4).
 *
 * The ADR says a stale `pending` write is re-enqueued after more than ten minutes, and
 * `docs/api/API.md` tells the client to poll until the status settles. Reaping only at worker
 * start and on the six-hourly `library.gc` broke that promise: a failed enqueue left the row
 * pollable as `pending` for hours. These tests hold the sweep to the bound the ADR states.
 */
import { join } from 'node:path';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { QUEUES, startBoss, uuidv7, type Sql } from '@berrydisco/db';
import type { PgBoss } from 'pg-boss';
import {
  makeTestConfig,
  openTestDatabase,
  resetDatabase,
  seedAdmin,
  TEST_DATABASE_URL,
} from '@berrydisco/test-utils';
import type { WorkerContext } from '../../src/import.js';
import { requeueStaleTagWrites, startTagWriteReaper } from '../../src/runtime.js';
import { TAG_WRITE_REAP_INTERVAL_MS, TAG_WRITE_STALE_MS } from '../../src/tag-write.js';

const silentLogger = {
  info: () => undefined,
  warn: () => undefined,
  error: () => undefined,
};

let sql: Sql;
let ctx: WorkerContext;
let cleanupDataDir: () => Promise<void>;
let boss: PgBoss;

beforeAll(async () => {
  const testConfig = await makeTestConfig();
  cleanupDataDir = testConfig.cleanup;
  sql = await openTestDatabase();
  ctx = {
    sql,
    config: testConfig.config,
    libraryRoot: join(testConfig.dataDir, 'library'),
    derivedRoot: join(testConfig.dataDir, 'derived'),
    inboxRoot: join(testConfig.dataDir, 'inbox'),
    logger: silentLogger,
  };
  boss = await startBoss(TEST_DATABASE_URL, silentLogger);
});

afterAll(async () => {
  await boss.stop({ graceful: true, timeout: 2_000 });
  await sql.end({ timeout: 5 });
  await cleanupDataDir();
});

beforeEach(async () => {
  await resetDatabase(sql);
  await seedAdmin(sql, ctx.config);
  await sql.unsafe(`DELETE FROM pgboss.job`).catch(() => undefined);
});

/**
 * A track row in the state a lost `tags.write` leaves behind: `pending`, claimed by nobody, with
 * an `updated_at` older than the ADR's ten-minute window.
 */
async function seedPendingTrack(options: { staleMs: number; revision?: number }): Promise<string> {
  const artistId = uuidv7();
  const albumId = uuidv7();
  const trackId = uuidv7();
  const suffix = trackId.slice(-12);
  await sql`
    INSERT INTO artists (id, name, name_key, sort_name)
    VALUES (${artistId}, ${`Reaper Artist ${suffix}`}, ${`reaper artist ${suffix}`}, 'Reaper Artist')
  `;
  await sql`
    INSERT INTO albums (id, album_artist_id, title, title_key)
    VALUES (${albumId}, ${artistId}, ${`Reaper Album ${suffix}`}, ${`reaper album ${suffix}`})
  `;
  await sql`
    INSERT INTO tracks (
      id, album_id, title, title_key, codec, container, bitrate_mode, metadata_confidence,
      file_path, sha256, file_size, tag_write_status, tag_write_revision, updated_at
    ) VALUES (
      ${trackId}, ${albumId}, 'Reaper Track', 'reaper track', 'flac', 'flac', 'vbr', 'high',
      ${`reaper/${trackId}.flac`}, ${trackId.replace(/-/g, '').padEnd(64, 'a')}, 1024, 'pending', ${options.revision ?? 3},
      now() - make_interval(secs => ${options.staleMs / 1000})
    )
  `;
  return trackId;
}

interface TagWriteJobRow {
  id: string;
  state: string;
  data: { trackId: string; revision: number };
}

async function tagWriteJobs(): Promise<TagWriteJobRow[]> {
  return sql<TagWriteJobRow[]>`
    SELECT id, state, data FROM pgboss.job WHERE name = ${QUEUES.tagsWrite} ORDER BY created_on
  `;
}

async function pollTagWriteJobs(
  predicate: (jobs: TagWriteJobRow[]) => boolean,
  timeoutMs = 10_000,
): Promise<TagWriteJobRow[]> {
  const deadline = Date.now() + timeoutMs;
  for (;;) {
    const jobs = await tagWriteJobs();
    if (predicate(jobs)) return jobs;
    if (Date.now() > deadline) {
      throw new Error(`tags.write was not re-enqueued within ${timeoutMs} ms`);
    }
    await new Promise((done) => setTimeout(done, 20));
  }
}

describe('tags.write reaper', () => {
  it('keeps the ADR bound: a stale row is re-sent within ten minutes of going stale', () => {
    // ADR-0015 §4: "the API ... re-enqueues rows whose `pending` state is more than ten minutes
    // old". Sweeping every 60 s means the worst case is 11 minutes, not "the next GC in six hours".
    expect(TAG_WRITE_REAP_INTERVAL_MS).toBeLessThan(TAG_WRITE_STALE_MS);
    expect(TAG_WRITE_REAP_INTERVAL_MS).toBeLessThanOrEqual(5 * 60 * 1000);
    // The runner must be on its own schedule, not the library GC's.
    expect(TAG_WRITE_REAP_INTERVAL_MS).toBeLessThan(6 * 60 * 60 * 1000);
  });

  it('re-enqueues a stale pending row and leaves a fresh one alone', async () => {
    const stale = await seedPendingTrack({ staleMs: TAG_WRITE_STALE_MS + 60_000, revision: 7 });
    const fresh = await seedPendingTrack({ staleMs: 30_000, revision: 2 });

    await requeueStaleTagWrites(boss, ctx);

    const jobs = await pollTagWriteJobs((rows) => rows.length > 0);
    expect(jobs).toHaveLength(1);
    expect(jobs[0]!.data.trackId).toBe(stale);
    expect(jobs[0]!.data.revision).toBe(7);
    expect(jobs.map((job) => job.data.trackId)).not.toContain(fresh);

    const statuses = await sql<{ id: string; tag_write_status: string }[]>`
      SELECT id, tag_write_status FROM tracks ORDER BY id
    `;
    for (const row of statuses) expect(row.tag_write_status).toBe('pending');
  });

  it('re-enqueues on the timer, without waiting for a library.gc', async () => {
    const stale = await seedPendingTrack({ staleMs: TAG_WRITE_STALE_MS + 60_000, revision: 4 });
    // The interval is injectable so the test drives the real timer instead of waiting an hour.
    const reaper = startTagWriteReaper(boss, ctx, 25);
    try {
      const jobs = await pollTagWriteJobs((rows) => rows.some((job) => job.data.trackId === stale));
      expect(jobs.filter((job) => job.data.trackId === stale)).toHaveLength(1);
    } finally {
      reaper.stop();
    }
  });

  it('stops sweeping when the worker shuts down', async () => {
    await seedPendingTrack({ staleMs: TAG_WRITE_STALE_MS + 60_000, revision: 5 });
    const reaper = startTagWriteReaper(boss, ctx, 25);
    await pollTagWriteJobs((rows) => rows.length > 0);
    reaper.stop();
    await sql`DELETE FROM pgboss.job WHERE name = ${QUEUES.tagsWrite}`;
    // Five intervals of silence: a stopped reaper must not enqueue anything while the row is
    // still stale, which is what makes `shutdown` in worker.ts able to reach `process.exit`.
    await new Promise((done) => setTimeout(done, 125));
    expect(await tagWriteJobs()).toEqual([]);
    const stillStale = await sql<{ count: number }[]>`
      SELECT count(*)::int AS count FROM tracks WHERE tag_write_status = 'pending'
    `;
    expect(stillStale[0]!.count).toBe(1);
  });
});
