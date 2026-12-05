import 'dotenv/config';
import { mkdir } from 'node:fs/promises';
import pino from 'pino';
import { loadConfig, derivedDir, inboxDir, libraryDir } from '@berrydisco/config';
import { assertSchemaCurrent, createSql, QUEUES, startBoss } from '@berrydisco/db';
import { MAX_PARALLEL_IMPORTS } from './batch.js';
import { registerQueues } from './runtime.js';
import type { WorkerContext } from './import.js';

const config = loadConfig();
const logger = pino({
  level: config.LOG_LEVEL,
  base: { service: 'berrydisco-worker' },
  redact: ['req.headers.authorization'],
});

/**
 * How long `SIGTERM` may keep the current batch running. Below Docker's default 10 s SIGKILL so
 * the process usually gets to fail its in-flight jobs for a retry instead of being killed with
 * them active (a `stop_grace_period` above this in `deploy/docker-compose.yml` lets an operator
 * wait for a slow FLAC instead; `docs/ops/DEPLOYMENT.md` §3).
 */
const SHUTDOWN_GRACE_MS = 8_000;

const sql = createSql(config.DATABASE_URL, {
  // One connection per in-flight import (the index transaction) plus the update statements
  // outside it, plus room for the GC sweep.
  max: Math.max(4, Math.min(config.WORKER_CONCURRENCY, MAX_PARALLEL_IMPORTS) + 2),
  applicationName: 'berrydisco-worker',
});

const ctx: WorkerContext = {
  sql,
  config,
  libraryRoot: libraryDir(config),
  derivedRoot: derivedDir(config),
  inboxRoot: inboxDir(config),
  logger,
};

// A rejected promise nobody awaited must not take the worker down mid-import: log it and keep
// consuming. pg-boss settles the affected job from the handler it belongs to, not from here.
process.on('unhandledRejection', (reason) => {
  logger.error({ err: reason }, 'unhandled promise rejection');
});

await mkdir(ctx.libraryRoot, { recursive: true });
await mkdir(ctx.inboxRoot, { recursive: true });
await mkdir(`${ctx.derivedRoot}/cover`, { recursive: true });

try {
  await assertSchemaCurrent(sql);
  const boss = await startBoss(config.DATABASE_URL, logger);
  const queues = await registerQueues(boss, ctx, config.WORKER_CONCURRENCY);

  logger.info(
    {
      requestedConcurrency: queues.requestedConcurrency,
      importConcurrency: queues.importConcurrency,
      maxParallelImports: MAX_PARALLEL_IMPORTS,
      queues: Object.values(QUEUES),
    },
    queues.importConcurrency < queues.requestedConcurrency
      ? 'BerryDisco worker listening (import concurrency clamped to the memory ceiling)'
      : 'BerryDisco worker listening',
  );

  const runGcNow = () =>
    boss.send(QUEUES.libraryGc, {}, { retryLimit: 1 }).catch((error: unknown) => {
      logger.warn({ err: error }, 'could not enqueue library.gc');
    });
  await runGcNow();
  const gcTimer = setInterval(() => void runGcNow(), 6 * 60 * 60 * 1000);

  let stopping = false;
  const shutdown = async (signal: string) => {
    if (stopping) return;
    stopping = true;
    const deadlineAt = Date.now() + SHUTDOWN_GRACE_MS;
    const remaining = () => Math.max(0, deadlineAt - Date.now());
    logger.info({ signal, graceMs: SHUTDOWN_GRACE_MS }, 'shutting down');
    clearInterval(gcTimer);
    // Stop fetching first: `offWork` lets the batch already claimed run to completion while no new
    // job is taken, then `stop()` closes the pool. The whole sequence shares one budget so a stuck
    // handler cannot hold the container open past its stop grace period.
    const stopPolling = Promise.allSettled(
      Object.values(QUEUES).map((queue) => boss.offWork(queue, { wait: true })),
    );
    let timer: NodeJS.Timeout | undefined;
    const drained = await Promise.race([
      stopPolling.then(() => true),
      new Promise<boolean>((resolve) => {
        timer = setTimeout(() => resolve(false), remaining());
        timer.unref?.();
      }),
    ]);
    if (timer) clearTimeout(timer);
    if (!drained) logger.warn({ active: queues.imports.active }, 'shutdown grace expired');
    await boss.stop({ graceful: true, timeout: Math.max(1_000, remaining()) }).catch((error: unknown) => {
      logger.warn({ err: error }, 'pg-boss did not stop cleanly');
    });
    // A batch abandoned by the grace race still holds the SQL pool; wait for it rather than pulling
    // the connections out from under an open transaction.
    const settled = await queues.imports.drain(remaining());
    if (!settled) logger.warn({ active: queues.imports.active }, 'imports still running at exit');
    await sql.end({ timeout: 5 }).catch(() => undefined);
    process.exit(0);
  };
  process.on('SIGTERM', () => void shutdown('SIGTERM'));
  process.on('SIGINT', () => void shutdown('SIGINT'));
} catch (error) {
  logger.error({ err: error }, 'worker failed to start');
  await sql.end({ timeout: 5 }).catch(() => undefined);
  process.exit(1);
}
