import 'dotenv/config';
import { mkdir } from 'node:fs/promises';
import pino from 'pino';
import { loadConfig, derivedDir, inboxDir, libraryDir } from '@berrydisco/config';
import { assertSchemaCurrent, createSql, JOB_RETRY_LIMIT, QUEUES, startBoss } from '@berrydisco/db';
import { runGc } from './gc.js';
import { importUpload, scanLibrary, type WorkerContext } from './import.js';
import { reapTagWrites, writeTrackTags } from './tag-write.js';

const config = loadConfig();
const logger = pino({
  level: config.LOG_LEVEL,
  base: { service: 'berrydisco-worker' },
  redact: ['req.headers.authorization'],
});

const sql = createSql(config.DATABASE_URL, {
  max: Math.max(4, config.WORKER_CONCURRENCY + 2),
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

await mkdir(ctx.libraryRoot, { recursive: true });
await mkdir(ctx.inboxRoot, { recursive: true });
await mkdir(`${ctx.derivedRoot}/cover`, { recursive: true });

try {
  await assertSchemaCurrent(sql);
  const boss = await startBoss(config.DATABASE_URL, logger);

  await boss.work<{ importId: string; uploadId: string }>(
    QUEUES.importUpload,
    { batchSize: config.WORKER_CONCURRENCY },
    async (jobs) => {
      for (const job of jobs) {
        logger.info({ jobId: job.id, ...job.data, retryCount: job.retryCount }, 'import.upload');
        await importUpload(ctx, job.data.importId, job.data.uploadId, job.retryCount, 3);
      }
    },
  );

  await boss.work<{ scanRoot?: string }>(
    QUEUES.importScan,
    { batchSize: 1 },
    async (jobs) => {
      for (const job of jobs) {
        logger.info({ jobId: job.id }, 'import.scan');
        const result = await scanLibrary(ctx, job.data.scanRoot ?? ctx.libraryRoot);
        logger.info({ jobId: job.id, ...result }, 'import.scan finished');
      }
    },
  );

  await boss.work<{ trackId: string; revision: number }>(
    QUEUES.tagsWrite,
    { batchSize: 1 },
    async (jobs) => {
      for (const job of jobs) {
        const outcome = await writeTrackTags(
          ctx,
          job.data.trackId,
          job.data.revision ?? 0,
          job.retryCount,
          JOB_RETRY_LIMIT,
        );
        logger.info(
          { jobId: job.id, trackId: job.data.trackId, retryCount: job.retryCount, outcome },
          'tags.write',
        );
      }
    },
  );

  await boss.work(QUEUES.libraryGc, { batchSize: 1 }, async (jobs) => {
    for (const job of jobs) {
      logger.info({ jobId: job.id }, 'library.gc');
      await runGc(ctx);
      // Lost `tags.write` jobs (enqueue failure, worker crash, the window between
      // rename() and the digest update) are re-sent from the row state.
      const reaped = await reapTagWrites(ctx);
      for (const item of reaped.requeued) {
        await boss
          .send(QUEUES.tagsWrite, { trackId: item.trackId, revision: item.revision })
          .catch((error: unknown) => {
            logger.warn({ err: error, trackId: item.trackId }, 'could not re-enqueue tags.write');
          });
      }
    }
  });

  logger.info(
    { concurrency: config.WORKER_CONCURRENCY, queues: Object.values(QUEUES) },
    'BerryDisco worker listening',
  );

  const runGcNow = () =>
    boss.send(QUEUES.libraryGc, {}, { retryLimit: 1 }).catch((error: unknown) => {
      logger.warn({ err: error }, 'could not enqueue library.gc');
    });
  await runGcNow();
  const gcTimer = setInterval(() => void runGcNow(), 6 * 60 * 60 * 1000);

  const shutdown = async (signal: string) => {
    logger.info({ signal }, 'shutting down');
    clearInterval(gcTimer);
    await boss.stop({ graceful: true, timeout: 10_000 }).catch(() => undefined);
    await sql.end({ timeout: 10 }).catch(() => undefined);
    process.exit(0);
  };
  process.on('SIGTERM', () => void shutdown('SIGTERM'));
  process.on('SIGINT', () => void shutdown('SIGINT'));
} catch (error) {
  logger.error({ err: error }, 'worker failed to start');
  await sql.end({ timeout: 5 }).catch(() => undefined);
  process.exit(1);
}
