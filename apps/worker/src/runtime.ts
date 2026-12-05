/**
 * Queue registration, separate from `worker.ts` so the wiring can be exercised by tests and by
 * `scripts/bench-import.ts` without booting the whole process.
 */
import { JOB_RETRY_LIMIT, QUEUES } from '@berrydisco/db';
import type { PgBoss } from 'pg-boss';
import { createBatchHandler, importConcurrency, type BatchHandler } from './batch.js';
import { runGc } from './gc.js';
import { importUpload, scanLibrary, type WorkerContext } from './import.js';
import { reapTagWrites, writeTrackTags } from './tag-write.js';

export interface ImportJobData {
  importId: string;
  uploadId: string;
}

export interface RegisteredQueues {
  /** `import.upload` with per-job settlement and `WORKER_CONCURRENCY`-bounded parallelism. */
  imports: BatchHandler<ImportJobData>;
  /** Concurrency actually used: `WORKER_CONCURRENCY`, clamped to the memory ceiling. */
  importConcurrency: number;
  /** Concurrency the operator asked for, before the clamp. */
  requestedConcurrency: number;
}

/**
 * Registers every consumer. `import.upload` is the only queue that runs jobs in parallel: it is
 * I/O-bound on hashing, tag parsing and one insert transaction per file. `import.scan` walks a
 * shared tree and `library.gc` is a single sweep, so both stay at `batchSize: 1`; `tags.write`
 * rewrites one file per job and would only add write contention.
 */
export async function registerQueues(
  boss: PgBoss,
  ctx: WorkerContext,
  requestedConcurrency: number,
): Promise<RegisteredQueues> {
  const logger = ctx.logger;
  const effective = importConcurrency(requestedConcurrency);

  const imports = createBatchHandler<ImportJobData>({
    queue: QUEUES.importUpload,
    concurrency: effective,
    logger,
    handle: async (job) => {
      logger.info({ jobId: job.id, ...job.data, retryCount: job.retryCount }, 'import.upload');
      await importUpload(
        ctx,
        job.data.importId,
        job.data.uploadId,
        job.retryCount,
        JOB_RETRY_LIMIT,
      );
    },
  });

  await boss.work<ImportJobData>(
    QUEUES.importUpload,
    { batchSize: imports.batchSize, perJobResults: true },
    imports.handler,
  );

  await boss.work<{ scanRoot?: string }>(QUEUES.importScan, { batchSize: 1 }, async (jobs) => {
    for (const job of jobs) {
      logger.info({ jobId: job.id }, 'import.scan');
      const result = await scanLibrary(ctx, job.data.scanRoot ?? ctx.libraryRoot);
      logger.info({ jobId: job.id, ...result }, 'import.scan finished');
    }
  });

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

  return {
    imports,
    importConcurrency: effective,
    requestedConcurrency,
  };
}
