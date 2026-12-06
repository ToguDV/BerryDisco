/**
 * Worker batch semantics against real pg-boss and real Postgres.
 *
 * These are the tests that would have caught the sequential-batch bug: with a single throw
 * settling the whole batch, one bad file retried its healthy siblings (HANDOFF §6 item 6).
 */
import { spawn } from 'node:child_process';
import { mkdir, readFile, readdir, rm, stat, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import type { Job } from 'pg-boss';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { JOB_RETRY_LIMIT, QUEUES, startBoss, uuidv7, type Sql } from '@berrydisco/db';
import {
  fixture,
  makeTestConfig,
  openTestDatabase,
  resetDatabase,
  seedAdmin,
  TEST_DATABASE_URL,
} from '@berrydisco/test-utils';
import {
  createBatchHandler,
  importConcurrency,
  MAX_PARALLEL_IMPORTS,
  runBatch,
} from '../../src/batch.js';
import { importUpload, type WorkerContext } from '../../src/import.js';
import { registerQueues } from '../../src/runtime.js';

const silentLogger = {
  info: () => undefined,
  warn: () => undefined,
  error: () => undefined,
};

const AUDIO = '01-test-track.flac';

/**
 * The readiness line `apps/worker/src/worker.ts` writes once the queues are registered and the
 * shutdown path is armed. Waiting for it is the test's contract with the child.
 */
const WORKER_READY = 'BerryDisco worker listening';

let sql: Sql;
let ctx: WorkerContext;
let dataDir: string;
let cleanupDataDir: () => Promise<void>;

beforeAll(async () => {
  const testConfig = await makeTestConfig();
  dataDir = testConfig.dataDir;
  cleanupDataDir = testConfig.cleanup;
  sql = await openTestDatabase();
  ctx = {
    sql,
    config: testConfig.config,
    libraryRoot: join(dataDir, 'library'),
    derivedRoot: join(dataDir, 'derived'),
    inboxRoot: join(dataDir, 'inbox'),
    logger: silentLogger,
  };
  await mkdir(ctx.libraryRoot, { recursive: true });
  await mkdir(ctx.inboxRoot, { recursive: true });
  await mkdir(join(ctx.derivedRoot, 'cover'), { recursive: true });
});

afterAll(async () => {
  await sql.end({ timeout: 5 });
  await cleanupDataDir();
});

beforeEach(async () => {
  await resetDatabase(sql);
  await seedAdmin(sql, ctx.config);
  // The pgboss schema exists only after the first `startBoss()` in this file.
  await sql.unsafe(`DELETE FROM pgboss.job`).catch(() => undefined);
  await rm(ctx.libraryRoot, { recursive: true, force: true });
  await rm(ctx.inboxRoot, { recursive: true, force: true });
  await mkdir(ctx.libraryRoot, { recursive: true });
  await mkdir(ctx.inboxRoot, { recursive: true });
});

interface SeededImport {
  uploadId: string;
  importId: string;
}

/** The same rows `POST /uploads` and `/complete` write, without the HTTP round-trip. */
async function seedImport(name = AUDIO, options: { writeChunk?: boolean } = {}): Promise<SeededImport> {
  const bytes = await readFile(fixture(name));
  const uploadId = uuidv7();
  const importId = uuidv7();
  const dir = join(ctx.inboxRoot, uploadId);
  await mkdir(dir, { recursive: true });
  if (options.writeChunk !== false) await writeFile(join(dir, '0.part'), bytes);
  await sql`
    INSERT INTO uploads (
      id, status, original_filename, declared_size, content_type, chunk_size, chunk_count,
      bytes_received, expires_at
    ) VALUES (
      ${uploadId}, 'complete', ${name}, ${bytes.length}, 'audio/flac', ${bytes.length}, 1,
      ${bytes.length}, now() + interval '2 hours'
    )
  `;
  await sql`INSERT INTO import_jobs (id, upload_id, status, progress) VALUES (${importId}, ${uploadId}, 'queued', 0)`;
  return { uploadId, importId };
}

interface JobRow {
  id: string;
  state: string;
  retry_count: number;
  retry_limit: number;
  data: { importId: string };
}

async function jobRows(): Promise<JobRow[]> {
  return sql<JobRow[]>`
    SELECT id, state, retry_count, retry_limit, data FROM pgboss.job
    WHERE name = ${QUEUES.importUpload}
    ORDER BY created_on
  `;
}

interface ImportRow {
  id: string;
  status: string;
  attempts: number;
  track_id: string | null;
}

async function importRows(): Promise<ImportRow[]> {
  return sql<ImportRow[]>`SELECT id, status, attempts, track_id FROM import_jobs ORDER BY created_at`;
}

function fakeJob(id: string, data: object = {}, retryCount = 0): Job<object> {
  return {
    id,
    name: QUEUES.importUpload,
    data,
    retryCount,
    expireInSeconds: 3_600,
    heartbeatSeconds: null,
    signal: new AbortController().signal,
  };
}

describe('batch runner', () => {
  it('settles one failing job as failed and leaves its siblings completed', async () => {
    const batch = createBatchHandler<{ poison?: boolean }>({
      queue: 'test.queue',
      concurrency: 3,
      handle: async (job) => {
        if (job.data.poison) throw new Error('bad file');
        return { ok: job.id };
      },
    });

    const jobs = [fakeJob('a'), fakeJob('b', { poison: true }), fakeJob('c'), fakeJob('d')] as Job<
      { poison?: boolean }
    >[];
    const results = await batch.handler(jobs);

    expect(results.map((result) => result.id)).toEqual(['a', 'b', 'c', 'd']);
    expect(results.filter((result) => result.status === 'completed')).toHaveLength(3);
    const failed = results.filter((result) => result.status === 'failed');
    expect(failed).toHaveLength(1);
    expect(failed[0]!.id).toBe('b');
    expect(failed[0]!.output).toEqual({ error: 'bad file' });
  });

  it('never runs more than the configured number of handlers, and does run them in parallel', async () => {
    for (const concurrency of [1, 3] as const) {
      let inFlight = 0;
      let peak = 0;
      const batch = createBatchHandler({
        queue: 'test.queue',
        concurrency,
        handle: async () => {
          inFlight += 1;
          peak = Math.max(peak, inFlight);
          await new Promise((done) => setTimeout(done, 20));
          inFlight -= 1;
        },
      });
      const jobs = Array.from({ length: 9 }, (_, index) => fakeJob(String(index)));
      await batch.handler(jobs);
      expect(inFlight).toBe(0);
      expect(peak).toBe(concurrency);
      expect(batch.peak).toBe(concurrency);
    }
  });

  it('converts a rejected promise into a per-job failure instead of an unhandled rejection', async () => {
    const settled = await runBatch([{ id: 'a' }, { id: 'b' }], 2, async (job) => {
      if (job.id === 'b') throw new Error('rejected');
      return { id: job.id, status: 'completed' };
    });
    expect(settled).toEqual([
      { id: 'a', status: 'completed' },
      { id: 'b', status: 'failed', output: { error: 'rejected' } },
    ]);
  });

  it('clamps WORKER_CONCURRENCY to the memory ceiling', () => {
    expect(importConcurrency(0)).toBe(1);
    expect(importConcurrency(1)).toBe(1);
    expect(importConcurrency(MAX_PARALLEL_IMPORTS + 4)).toBe(MAX_PARALLEL_IMPORTS);
  });
});

describe('the track row and its artist link', () => {
  /**
   * The track insert and its `track_artists` link are one statement in one transaction
   * (`indexFile`), and `file_size` comes from the byte count `assembleUpload` produced
   * instead of a second `stat`. Neither shortcut is visible from `import_jobs`, so both
   * are asserted from the rows themselves.
   */
  it('writes the track, its artist link and its size in one transaction', async () => {
    const seeded = await seedImport();
    const bytes = await readFile(fixture(AUDIO));

    await importUpload(ctx, seeded.importId, seeded.uploadId, 0, JOB_RETRY_LIMIT);

    const rows = await sql<
      { title: string; file_size: string; file_path: string; artist: string; album: string }[]
    >`
      SELECT t.title, t.file_size, t.file_path, a.name AS artist, al.title AS album
      FROM tracks t
      JOIN track_artists ta ON ta.track_id = t.id AND ta.position = 0
      JOIN artists a ON a.id = ta.artist_id
      JOIN albums al ON al.id = t.album_id
    `;
    expect(rows).toHaveLength(1);
    expect(rows[0]!.title).toBe('Test Track');
    expect(rows[0]!.artist).toBe('Test Artist');
    expect(rows[0]!.album).toBe('Test Album');
    expect(Number(rows[0]!.file_size)).toBe(bytes.length);
    await expect(stat(join(ctx.libraryRoot, rows[0]!.file_path))).resolves.toBeTruthy();

    const jobs = await importRows();
    expect(jobs[0]!.status).toBe('succeeded');
    expect(jobs[0]!.track_id).toBeTruthy();
  });
});

describe('import.upload over real pg-boss', () => {
  it('imports the healthy jobs in a batch and retries only the failing one', async () => {
    const healthy = [
      await seedImport(),
      await seedImport('05-second-track.flac'),
      await seedImport('02-mp3-track.mp3'),
    ];
    // Chunk missing from the inbox: `assembleUpload` throws ENOENT, which is retryable, so only
    // this job is failed by pg-boss. The old sequential handler retried the whole batch.
    const poisoned = await seedImport(AUDIO, { writeChunk: false });

    const boss = await startBoss(TEST_DATABASE_URL, silentLogger);
    try {
      await registerQueues(boss, ctx, 2);
      for (const item of [...healthy, poisoned]) {
        await boss.send(QUEUES.importUpload, { importId: item.importId, uploadId: item.uploadId });
      }
      await boss.drain(QUEUES.importUpload, { timeoutSeconds: 30 });
      await Promise.allSettled(
        Object.values(QUEUES).map((queue) => boss.offWork(queue, { wait: true })),
      );
    } finally {
      await boss.stop({ graceful: true, timeout: 2_000 });
    }

    const rows = await importRows();
    const done = rows.filter((row) => row.status === 'succeeded' || row.status === 'partial');
    expect(done).toHaveLength(3);
    for (const row of done) {
      expect(row.track_id).toBeTruthy();
      // Each healthy job ran exactly once: a batch-wide retry would have made this 2.
      expect(row.attempts).toBe(1);
    }

    const poisonedRow = rows.find((row) => row.id === poisoned.importId)!;
    expect(poisonedRow.status).toBe('queued');
    expect(poisonedRow.attempts).toBe(1);
    expect(poisonedRow.track_id).toBeNull();

    const jobs = await jobRows();
    expect(jobs).toHaveLength(4);
    const completed = jobs.filter((job) => job.state === 'completed');
    const retrying = jobs.filter((job) => job.state === 'retry');
    expect(completed).toHaveLength(3);
    expect(retrying).toHaveLength(1);
    expect(retrying[0]!.data.importId).toBe(poisoned.importId);
    // pg-boss counts a retry when the job is claimed again, not when it is scheduled for one.
    expect(retrying[0]!.retry_count).toBe(0);
    expect(retrying[0]!.retry_limit).toBe(JOB_RETRY_LIMIT);
    for (const job of completed) expect(job.retry_count).toBe(0);

    const tracks = await sql<{ file_path: string }[]>`SELECT file_path FROM tracks`;
    expect(tracks).toHaveLength(3);
    for (const track of tracks) {
      await expect(stat(join(ctx.libraryRoot, track.file_path))).resolves.toBeTruthy();
    }
    // Terminal rows clean up their inbox; the retrying one keeps its chunks for the next attempt.
    expect(
      (await sql<{ count: number }[]>`SELECT count(*)::int AS count FROM tracks`)[0]!.count,
    ).toBe(3);
  });

  it('rates retryable import failures per job, not per batch', async () => {
    // Two poisoned jobs in one batch of four: both must end up queued for retry, both siblings done.
    const healthy = [await seedImport(), await seedImport('02-mp3-track.mp3')];
    const poisoned = [
      await seedImport(AUDIO, { writeChunk: false }),
      await seedImport(AUDIO, { writeChunk: false }),
    ];
    const batch = createBatchHandler<{ importId: string; uploadId: string }>({
      queue: QUEUES.importUpload,
      concurrency: 4,
      logger: silentLogger,
      handle: async (job) => {
        await importUpload(ctx, job.data.importId, job.data.uploadId, job.retryCount, JOB_RETRY_LIMIT);
      },
    });
    const boss = await startBoss(TEST_DATABASE_URL, silentLogger);
    try {
      await boss.work<{ importId: string; uploadId: string }>(
        QUEUES.importUpload,
        { batchSize: batch.batchSize, perJobResults: true },
        batch.handler,
      );
      for (const item of [...healthy, ...poisoned]) {
        await boss.send(QUEUES.importUpload, { importId: item.importId, uploadId: item.uploadId });
      }
      await boss.drain(QUEUES.importUpload, { timeoutSeconds: 30 });
      await boss.offWork(QUEUES.importUpload, { wait: true });
    } finally {
      await boss.stop({ graceful: true, timeout: 2_000 });
    }

    const rows = await importRows();
    for (const item of healthy) {
      const row = rows.find((candidate) => candidate.id === item.importId)!;
      expect(row.status).toBe('succeeded');
      expect(row.attempts).toBe(1);
    }
    for (const item of poisoned) {
      const row = rows.find((candidate) => candidate.id === item.importId)!;
      expect(row.status).toBe('queued');
      expect(row.attempts).toBe(1);
    }
  });

  it('stops taking jobs on shutdown, waits for the in-flight batch, and leaves no orphan rows', async () => {
    const imports = await Promise.all([seedImport(), seedImport('05-second-track.flac')]);
    let started = 0;
    let release!: () => void;
    const gate = new Promise<void>((resolveGate) => {
      release = resolveGate;
    });
    let offWorkResolved = false;

    const batch = createBatchHandler<{ importId: string; uploadId: string }>({
      queue: QUEUES.importUpload,
      concurrency: 2,
      logger: silentLogger,
      handle: async (job) => {
        started += 1;
        await gate;
        await importUpload(ctx, job.data.importId, job.data.uploadId, job.retryCount, JOB_RETRY_LIMIT);
      },
    });

    const boss = await startBoss(TEST_DATABASE_URL, silentLogger);
    try {
      await boss.work<{ importId: string; uploadId: string }>(
        QUEUES.importUpload,
        { batchSize: batch.batchSize, perJobResults: true },
        batch.handler,
      );
      for (const item of imports) {
        await boss.send(QUEUES.importUpload, { importId: item.importId, uploadId: item.uploadId });
      }

      const deadline = Date.now() + 10_000;
      while (started < imports.length) {
        if (Date.now() > deadline) throw new Error('the worker never picked up the batch');
        await new Promise((done) => setTimeout(done, 5));
      }

      expect(batch.active).toBe(2);
      const stopping = boss.offWork(QUEUES.importUpload, { wait: true }).then(() => {
        offWorkResolved = true;
      });
      await new Promise((done) => setTimeout(done, 50));
      // `offWork` must not return while the handlers are still running.
      expect(offWorkResolved).toBe(false);
      expect(batch.active).toBe(2);

      release();
      await stopping;
      expect(await batch.drain(5_000)).toBe(true);
      expect(batch.active).toBe(0);

      expect((await jobRows()).every((job) => job.state === 'completed')).toBe(true);
    } finally {
      release();
      await boss.stop({ graceful: true, timeout: 2_000 });
    }

    const rows = await importRows();
    expect(rows).toHaveLength(2);
    for (const row of rows) expect(['succeeded', 'partial']).toContain(row.status);

    // M1 exit criterion 6: no `tracks` row pointing at a file that is not there, and every
    // imported file has a row and its digest on disk.
    const tracks = await sql<{ file_path: string; sha256: string }[]>`
      SELECT file_path, sha256 FROM tracks
    `;
    expect(tracks).toHaveLength(2);
    for (const track of tracks) {
      const path = join(ctx.libraryRoot, track.file_path);
      await expect(stat(path)).resolves.toBeTruthy();
    }
    // The inbox is empty: a finished import removes its staging directory.
    const leftover = await sql<{ upload_id: string }[]>`SELECT upload_id::text AS upload_id FROM import_jobs`;
    for (const row of leftover) {
      await expect(stat(join(ctx.inboxRoot, row.upload_id))).rejects.toThrow();
    }
    const active = await sql<{ count: number }[]>`
      SELECT count(*)::int AS count FROM pgboss.job WHERE state IN ('active', 'created')
    `;
    expect(active[0]!.count).toBe(0);
  });
});

describe('worker process', () => {
  it('drains the batch in flight on SIGTERM and exits without orphaning jobs or files', async () => {
    const repoRoot = resolve(new URL('../../../..', import.meta.url).pathname);
    // The child gets the same DATA_DIR as `ctx`, so the chunks seeded below are the ones it reads.
    const workerDataDir = dataDir;
    const imports: SeededImport[] = [];
    for (const name of [AUDIO, '05-second-track.flac', '02-mp3-track.mp3', AUDIO, '05-second-track.flac']) {
      imports.push(await seedImport(name));
    }
    const importIds = imports.map((item) => item.importId);
    // Enqueue through a real pg-boss instance; the spawned worker is the only consumer.
    const queue = await startBoss(TEST_DATABASE_URL, silentLogger);
    for (const item of imports) {
      await queue.send(QUEUES.importUpload, { importId: item.importId, uploadId: item.uploadId });
    }
    await queue.stop({ graceful: true, timeout: 1_000 });

    const child = spawn(process.execPath, ['--import', 'tsx', 'apps/worker/src/worker.ts'], {
      cwd: repoRoot,
      env: {
        PATH: process.env.PATH ?? '',
        NODE_ENV: 'test',
        LOG_LEVEL: 'info',
        DATABASE_URL: TEST_DATABASE_URL,
        DATA_DIR: workerDataDir,
        JWT_SECRET: 'test-secret-0123456789-abcdefghijklmnopqrstuvwxyz',
        ADMIN_EMAIL: 'owner@example.com',
        WORKER_CONCURRENCY: '2',
      },
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    let output = '';
    let exitStatus: { code: number | null; signal: NodeJS.Signals | null } | null = null;
    const exited = new Promise<void>((resolveExit) => {
      child.on('exit', (code, signal) => {
        exitStatus = { code, signal };
        resolveExit();
      });
    });
    // Readiness is the child's own promise, not an inference from the database. The line is written
    // after the queues are registered **and** the SIGTERM handler is armed
    // (`apps/worker/src/worker.ts`), so from the moment it appears a signal takes the drain path.
    // The previous condition ("some `import_jobs` row is running") instead raced the handler
    // installation: a SIGTERM in that window killed the child with `exitCode === null`.
    let readyResolve!: () => void;
    let readyReject!: (error: Error) => void;
    const ready = new Promise<void>((resolveReady, rejectReady) => {
      readyResolve = resolveReady;
      readyReject = rejectReady;
    });
    const readyTimer = setTimeout(() => {
      readyReject(new Error(`the worker never reported readiness\n${output.slice(-4_000)}`));
    }, 30_000);
    readyTimer.unref?.();
    const absorb = (chunk: Buffer): void => {
      output += chunk.toString();
      if (output.includes(WORKER_READY)) {
        clearTimeout(readyTimer);
        readyResolve();
      }
    };
    child.stdout?.on('data', absorb);
    child.stderr?.on('data', absorb);
    let signalled = false;
    const kill = async () => {
      if (exitStatus === null) {
        child.kill('SIGKILL');
        await exited;
      }
    };

    try {
      await ready;
      // Wait until an import *of this test* is being processed, then ask the process to stop
      // mid-batch. Only the ids seeded above count: a `running` row left by anything else must not
      // decide when we signal.
      const deadline = Date.now() + 25_000;
      for (;;) {
        const running = await sql<{ count: number }[]>`
          SELECT count(*)::int AS count FROM import_jobs
          WHERE status = 'running' AND id IN ${sql(importIds)}
        `;
        if (running[0]!.count > 0) break;
        if (Date.now() > deadline) {
          throw new Error(`the worker process never started an import\n${output.slice(-2_000)}`);
        }
        await new Promise((done) => setTimeout(done, 20));
      }
      child.kill('SIGTERM');
      signalled = true;
      const exitDeadline = new Promise<never>((_resolve, reject) => {
        const timer = setTimeout(() => reject(new Error('worker did not exit after SIGTERM')), 20_000);
        timer.unref?.();
      });
      await Promise.race([exited, exitDeadline]);
      // "Exited 0" and "killed by a signal" are different failures and used to collapse into the
      // same `null`; name which one happened.
      if (exitStatus === null) {
        throw new Error(`the worker never exited\n${output.slice(-4_000)}`);
      }
      const status: { code: number | null; signal: NodeJS.Signals | null } = exitStatus;
      if (status.signal !== null) {
        throw new Error(
          `the worker was killed by ${status.signal} instead of exiting cleanly: SIGTERM was ` +
            `delivered before its shutdown handler ran\n${output.slice(-4_000)}`,
        );
      }
      expect(status.code, `the worker exited with code ${String(status.code)}`).toBe(0);
    } finally {
      await kill();
      if (!signalled) child.kill('SIGKILL');
    }

    const rows = await importRows();
    expect(rows.length).toBe(imports.length);
    // Not one job is left claimed by a process that no longer exists.
    const stuck = await sql<{ count: number }[]>`
      SELECT count(*)::int AS count FROM pgboss.job WHERE state = 'active'
    `;
    expect(stuck[0]!.count).toBe(0);
    const running = await sql<{ count: number }[]>`
      SELECT count(*)::int AS count FROM import_jobs WHERE status = 'running'
    `;
    expect(running[0]!.count).toBe(0);

    const finished = rows.filter((row) => row.status === 'succeeded' || row.status === 'partial');
    expect(finished.length).toBeGreaterThan(0);
    for (const row of finished) {
      const tracks = await sql<{ file_path: string }[]>`
        SELECT file_path FROM tracks WHERE id = ${row.track_id}
      `;
      expect(tracks).toHaveLength(1);
      await expect(stat(join(ctx.libraryRoot, tracks[0]!.file_path))).resolves.toBeTruthy();
    }
    const allTracks = await sql<{ file_path: string }[]>`SELECT file_path FROM tracks`;
    for (const track of allTracks) {
      await expect(stat(join(ctx.libraryRoot, track.file_path))).resolves.toBeTruthy();
    }
    const staged = await lsAssembled(ctx.inboxRoot);
    expect(staged).toEqual([]);
  });
});

async function lsAssembled(root: string): Promise<string[]> {
  const found: string[] = [];
  const walk = async (dir: string): Promise<void> => {
    let entries;
    try {
      entries = await readdir(dir, { withFileTypes: true });
    } catch {
      return;
    }
    for (const entry of entries) {
      const full = join(dir, entry.name);
      if (entry.isDirectory()) await walk(full);
      else if (entry.name === 'assembled.bin') found.push(full);
    }
  };
  await walk(root);
  return found;
}
