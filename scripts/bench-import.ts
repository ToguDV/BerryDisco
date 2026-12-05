/**
 * Measures import throughput for the worker's `import.upload` queue.
 *
 * Baseline and parallel runs use the same code path, so the only variable is how many handlers an
 * `WORKER_CONCURRENCY`-sized batch runs at once:
 *
 *   CONCURRENCY=1                  one job at a time (the pre-2026-12 behaviour: batchSize > 1 but a
 *                                  sequential `for` loop, i.e. effective concurrency 1)
 *   CONCURRENCY=2,4                up to N jobs in flight, settled individually (current behaviour)
 *
 * It seeds a disposable database with N upload sessions over the committed fixtures (each copy gets
 * an 8-byte trailer so `sha256` is unique without changing the audio, tag or cover), enqueues the
 * jobs into a real pg-boss queue, and drives them through the real worker (`registerQueues`), so
 * hashing, `music-metadata`, sharp cover resizing, the index transaction and pg-boss are all in the
 * measurement.
 *
 *   BENCH_DATABASE_URL=postgres://berrydisco:test@localhost:55432/berrydisco_wc \
 *     CONCURRENCY=1,2,4 JOBS=24 pnpm exec tsx scripts/bench-import.ts
 *
 * Never point this at a database you care about: it truncates tracks, albums, artists, uploads and
 * import_jobs, and deletes library files under the temporary DATA_DIR it creates.
 */
import { mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { QUEUES, createSql, startBoss, uuidv7 } from '@berrydisco/db';
import { registerQueues } from '../apps/worker/src/runtime.js';
import type { WorkerContext } from '../apps/worker/src/import.js';
import {
  makeTestConfig,
  openTestDatabase,
  resetDatabase,
  seedAdmin,
} from '@berrydisco/test-utils';

const url = process.env.BENCH_DATABASE_URL;
if (!url) {
  console.error('BENCH_DATABASE_URL is required (use a disposable database)');
  process.exit(1);
}

const JOBS = Number(process.env.JOBS ?? 24);
const CONCURRENCY = (process.env.CONCURRENCY ?? '1,2,4')
  .split(',')
  .map((value) => Number(value.trim()))
  .filter((value) => Number.isFinite(value) && value >= 1);

const FIXTURES = [
  '01-test-track.flac',
  '02-mp3-track.mp3',
  '05-second-track.flac',
  '04-untagged.mp3',
];

const silentLogger = {
  info: () => undefined,
  warn: () => undefined,
  error: () => undefined,
};

const { config, dataDir, cleanup } = await makeTestConfig({ DATABASE_URL: url });
const libraryRoot = join(dataDir, 'library');
const inboxRoot = join(dataDir, 'inbox');
const derivedRoot = join(dataDir, 'derived');

const sql = await openTestDatabase(url);
await resetDatabase(sql);
await seedAdmin(sql, config);

/** Mirrors the pool `apps/worker/src/worker.ts` opens for the same concurrency. */
function workerPool(concurrency: number) {
  const max = Math.max(4, Math.min(concurrency, 4) + 2);
  return { sql: createSql(url!, { max, applicationName: 'berrydisco-worker' }), max };
}

const sampler = createSql(url, { max: 2, applicationName: 'berrydisco-bench-sampler' });
const boss = await startBoss(url, silentLogger);
const fixtureBytes = new Map<string, Buffer>();
for (const name of FIXTURES) fixtureBytes.set(name, await readFile(resolve('test/fixtures', name)));

interface PoolSample {
  connections: number;
  active: number;
  waiting: number;
}

async function poolSample(): Promise<PoolSample> {
  const rows = await sampler<{ connections: number; active: number; waiting: number }[]>`
    SELECT
      count(*)::int AS connections,
      count(*) FILTER (WHERE state = 'active')::int AS active,
      count(*) FILTER (WHERE wait_event_type = 'Lock')::int AS waiting
    FROM pg_stat_activity
    WHERE application_name IN ('berrydisco-worker', 'berrydisco')
  `;
  return rows[0] ?? { connections: 0, active: 0, waiting: 0 };
}

async function clearLibrary(): Promise<void> {
  for (const dir of [libraryRoot, inboxRoot, derivedRoot]) {
    await rm(dir, { recursive: true, force: true });
    await mkdir(dir, { recursive: true });
  }
}

interface SeededJob {
  uploadId: string;
  importId: string;
  bytes: number;
}

/** One upload session with its single inbox chunk, ready for `assembleUpload`. */
async function seedJob(index: number): Promise<SeededJob> {
  const name = FIXTURES[index % FIXTURES.length]!;
  const base = fixtureBytes.get(name)!;
  // `BD` + a decimal index keeps the sha unique without touching the audio frames or tags.
  const trailer = Buffer.from(`BD${String(index).padStart(6, '0')}`);
  const bytes = Buffer.concat([base, trailer]);
  const uploadId = uuidv7();
  const importId = uuidv7();
  const dir = join(inboxRoot, uploadId);
  await mkdir(dir, { recursive: true });
  await writeFile(join(dir, '0.part'), bytes);
  await sql`
    INSERT INTO uploads (
      id, status, original_filename, declared_size, content_type, sha256_declared,
      chunk_size, chunk_count, bytes_received, expires_at
    ) VALUES (
      ${uploadId}, 'complete', ${name}, ${bytes.length}, 'audio/octet-stream', NULL,
      ${bytes.length}, 1, ${bytes.length}, now() + interval '2 hours'
    )
  `;
  await sql`
    INSERT INTO import_jobs (id, upload_id, status, progress)
    VALUES (${importId}, ${uploadId}, 'queued', 0)
  `;
  return { uploadId, importId, bytes: bytes.length };
}

interface LatencyRow {
  id: string;
  status: string;
  started_at: Date | null;
  finished_at: Date | null;
}

function percentile(values: number[], p: number): number {
  if (values.length === 0) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  const index = Math.min(sorted.length - 1, Math.floor((p / 100) * sorted.length));
  return sorted[index]!;
}

interface RoundResult {
  concurrency: number;
  wallMs: number;
  jobs: number;
  succeeded: number;
  jobsPerSecond: number;
  p50: number;
  p95: number;
  max: number;
  pool: PoolSample;
  sqlPoolMax: number;
}

async function runRound(concurrency: number, jobs = JOBS): Promise<RoundResult> {
  await resetDatabase(sql);
  await clearLibrary();
  await boss.deleteAllJobs(QUEUES.importUpload);

  const pool = workerPool(concurrency);
  const ctx: WorkerContext = {
    sql: pool.sql,
    config,
    libraryRoot,
    derivedRoot,
    inboxRoot,
    logger: silentLogger,
  };
  const registered = await registerQueues(boss, ctx, concurrency);
  const seeded: SeededJob[] = [];
  for (let index = 0; index < jobs; index += 1) {
    const job = await seedJob(index);
    seeded.push(job);
    await boss.send(QUEUES.importUpload, { importId: job.importId, uploadId: job.uploadId });
  }

  const poolPeak: PoolSample = { connections: 0, active: 0, waiting: 0 };
  let sampling = true;
  const sampleLoop = (async () => {
    while (sampling) {
      const sample = await poolSample().catch(() => null);
      if (sample) {
        poolPeak.connections = Math.max(poolPeak.connections, sample.connections);
        poolPeak.active = Math.max(poolPeak.active, sample.active);
        poolPeak.waiting = Math.max(poolPeak.waiting, sample.waiting);
      }
      await new Promise((done) => setTimeout(done, 25));
    }
  })();

  const startedAt = performance.now();
  await boss.drain(QUEUES.importUpload, { timeoutSeconds: 600 });
  const wallMs = performance.now() - startedAt;
  sampling = false;
  await sampleLoop;

  const rows = await sql<LatencyRow[]>`
    SELECT id, status, started_at, finished_at FROM import_jobs
  `;
  const durations = rows
    .filter((row) => row.started_at && row.finished_at)
    .map((row) => row.finished_at!.getTime() - row.started_at!.getTime());
  // `partial` imported the file and recorded warnings; it is done, not failed.
  const succeeded = rows.filter((row) => row.status === 'succeeded' || row.status === 'partial').length;

  for (const queue of Object.values(QUEUES)) {
    await boss.offWork(queue, { wait: true });
  }
  await registered.imports.drain(10_000);
  await pool.sql.end({ timeout: 5 });

  return {
    concurrency,
    wallMs,
    jobs: seeded.length,
    succeeded,
    jobsPerSecond: (succeeded / wallMs) * 1000,
    p50: percentile(durations, 50),
    p95: percentile(durations, 95),
    max: durations.length > 0 ? Math.max(...durations) : 0,
    pool: poolPeak,
    sqlPoolMax: pool.max,
  };
}

console.log(
  `bench-import: ${JOBS} jobs, fixtures ${FIXTURES.join(', ')}, database ${url.replace(/:[^:@]*@/, ':***@')}`,
);

// First round pays for JIT, libvips load and pg-boss queue creation; keep it out of the table.
await runRound(1, Math.min(4, JOBS));

const results: RoundResult[] = [];
for (const concurrency of CONCURRENCY) {
  const result = await runRound(concurrency);
  results.push(result);
  console.log(
    [
      `concurrency=${String(result.concurrency).padEnd(2)}`,
      `wall=${result.wallMs.toFixed(0)}ms`,
      `jobs/s=${result.jobsPerSecond.toFixed(2)}`,
      `done=${result.succeeded}/${result.jobs}`,
      `p50=${result.p50.toFixed(0)}ms`,
      `p95=${result.p95.toFixed(0)}ms`,
      `max=${result.max.toFixed(0)}ms`,
      `pg conns<=${result.pool.connections} (sql pool max=${result.sqlPoolMax} + pg-boss 5)`,
      `active queries<=${result.pool.active}`,
      `lock waits<=${result.pool.waiting}`,
    ].join('  '),
  );
}

const baseline = results.find((result) => result.concurrency === 1);
if (baseline) {
  for (const result of results) {
    if (result.concurrency === 1) continue;
    const speedup = result.jobsPerSecond / baseline.jobsPerSecond;
    console.log(
      `concurrency=${result.concurrency}: ${speedup.toFixed(2)}x jobs/s vs concurrency=1, ` +
        `p95 ${(result.p95 / (baseline.p95 || 1)).toFixed(2)}x`,
    );
  }
}

await boss.stop({ graceful: true, timeout: 5_000 });
await sql.end({ timeout: 5 });
await sampler.end({ timeout: 5 });
await cleanup();
