import 'dotenv/config';
import { mkdir } from 'node:fs/promises';
import pino from 'pino';
import { loadConfig, derivedDir, inboxDir, libraryDir, type AppConfig } from '@berrydisco/config';
import { assertSchemaCurrent, createSql, enabledQueues, QUEUES, startBoss } from '@berrydisco/db';
import { createSlskdClient } from '@berrydisco/soulseek';
import { MAX_PARALLEL_IMPORTS } from './batch.js';
import { logConfigInvalid } from './lib/log-event.js';
import {
  registerQueues,
  startEnrichmentSweep,
  startTagWriteReaper,
  sweepMissingEnrichments,
  type EnrichmentSweepTimer,
  type TagWriteReaper,
} from './runtime.js';
import type { WorkerContext } from './import.js';
import { startSoulseekSweep, type SoulseekSweepTimer } from './soulseek.js';

function loadConfigOrExit(): AppConfig {
  try {
    return loadConfig();
  } catch (error) {
    // Configuration failed before the configured logger exists; pino's default level still
    // emits fatal (60), and the helper logs key names only, never their values.
    logConfigInvalid(pino({ base: { service: 'berrydisco-worker' } }), error);
    process.exit(1);
  }
}

const config = loadConfigOrExit();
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

const soulseek = config.soulseekEnabled
  ? createSlskdClient({
      baseUrl: config.soulseekBaseUrl ?? '',
      ...(config.soulseekApiKey ? { apiKey: config.soulseekApiKey } : {}),
    })
  : undefined;

const ctx: WorkerContext = {
  sql,
  config,
  libraryRoot: libraryDir(config),
  derivedRoot: derivedDir(config),
  inboxRoot: inboxDir(config),
  logger,
  ...(soulseek ? { soulseek } : {}),
};

// A rejected promise nobody awaited must not take the worker down mid-import: log it and keep
// consuming. pg-boss settles the affected job from the handler it belongs to, not from here.
process.on('unhandledRejection', (reason) => {
  logger.error({ err: reason }, 'unhandled promise rejection');
});

/**
 * The readiness contract for whoever launched this process (the E2E suite, the SIGTERM test,
 * `deploy/`): written only once the queues are registered **and** the shutdown path is armed.
 * Anything watching this line may signal the process at any time and get an orderly drain.
 */
const READY_LOG = 'BerryDisco worker listening';

// Signal handlers are installed before anything starts consuming. `registerQueues()` claims jobs
// as soon as it runs — `import_jobs.status` becomes `running` inside a handler, so a launcher that
// waits for that row and then sends SIGTERM used to hit the window in which `process.on('SIGTERM')`
// did not exist yet; the default disposition killed the process with no drain and `exitCode` null.
// A signal that arrives during boot is buffered here and honoured as soon as `shutdown` is armed.
let shutdownNow: ((signal: string) => Promise<void>) | null = null;
let bootSignal: string | null = null;
const onSignal = (signal: string): void => {
  if (shutdownNow) {
    void shutdownNow(signal);
    return;
  }
  bootSignal ??= signal;
};
process.on('SIGTERM', () => onSignal('SIGTERM'));
process.on('SIGINT', () => onSignal('SIGINT'));

await mkdir(ctx.libraryRoot, { recursive: true });
await mkdir(ctx.inboxRoot, { recursive: true });
await mkdir(`${ctx.derivedRoot}/cover`, { recursive: true });

try {
  await assertSchemaCurrent(sql);
  const boss = await startBoss(config.DATABASE_URL, logger, {
    queues: enabledQueues(
      config.TRANSCODE_ENABLED,
      config.enableEnrichment,
      config.soulseekEnabled,
      config.enableLyrics,
    ),
  });
  // Late-bound so a context can exist before pg-boss does: `importUpload` enqueues the derivative
  // after its row commits (ADR-0021). `boss.send` only inserts a row, so awaiting it costs nothing
  // the import budget cares about.
  ctx.enqueue = (queue, data) => boss.send(queue, data);
  const queues = await registerQueues(boss, ctx, config.WORKER_CONCURRENCY);

  if (config.enableEnrichment) {
    await sweepMissingEnrichments(boss, ctx);
  }

  const runGcNow = () =>
    boss.send(QUEUES.libraryGc, {}, { retryLimit: 1 }).catch((error: unknown) => {
      logger.warn({ err: error }, 'could not enqueue library.gc');
    });
  const gcTimer = setInterval(() => void runGcNow(), 6 * 60 * 60 * 1000);
  // ADR-0015 §4 bounds a lost `tags.write` to ten minutes; the six-hourly library GC alone left a
  // failed enqueue pollable as `pending` for hours. This timer is that bound and nothing else: the
  // GC sweep keeps its own schedule.
  const reaper: TagWriteReaper = startTagWriteReaper(boss, ctx);
  const enrichmentSweep: EnrichmentSweepTimer | null = config.enableEnrichment
    ? startEnrichmentSweep(boss, ctx)
    : null;
  const soulseekSweep: SoulseekSweepTimer | null = config.soulseekEnabled
    ? startSoulseekSweep(ctx)
    : null;

  let stopping = false;
  const shutdown = async (signal: string) => {
    if (stopping) return;
    stopping = true;
    const deadlineAt = Date.now() + SHUTDOWN_GRACE_MS;
    const remaining = () => Math.max(0, deadlineAt - Date.now());
    logger.info({ signal, graceMs: SHUTDOWN_GRACE_MS }, 'shutting down');
    clearInterval(gcTimer);
    reaper.stop();
    enrichmentSweep?.stop();
    soulseekSweep?.stop();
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
  // Armed: from here on a signal takes the drain path instead of the default action.
  shutdownNow = shutdown;

  logger.info(
    {
      requestedConcurrency: queues.requestedConcurrency,
      importConcurrency: queues.importConcurrency,
      maxParallelImports: MAX_PARALLEL_IMPORTS,
      queues: Object.values(QUEUES),
      transcodeEnabled: config.TRANSCODE_ENABLED,
      lyricsEnabled: config.enableLyrics,
      soulseekEnabled: config.soulseekEnabled,
    },
    queues.importConcurrency < queues.requestedConcurrency
      ? `${READY_LOG} (import concurrency clamped to the memory ceiling)`
      : READY_LOG,
  );

  if (bootSignal) {
    logger.info({ signal: bootSignal }, 'stop signal received during boot; shutting down');
    void shutdown(bootSignal);
  } else {
    await runGcNow();
  }
} catch (error) {
  logger.error({ err: error }, 'worker failed to start');
  await sql.end({ timeout: 5 }).catch(() => undefined);
  process.exit(1);
}
