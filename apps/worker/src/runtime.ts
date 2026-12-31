/**
 * Queue registration, separate from `worker.ts` so the wiring can be exercised by tests and by
 * `scripts/bench-import.ts` without booting the whole process.
 */
import { JOB_RETRY_LIMIT, QUEUES } from '@berrydisco/db';
import type { PgBoss } from 'pg-boss';
import { createBatchHandler, importConcurrency, type BatchHandler } from './batch.js';
import { enqueueMissingEnrichments, processEnrichmentJob, type EnrichmentJobData } from './enrichment.js';
import { processLyricsJob, type LyricsJobData } from './lyrics.js';
import { analyzeTrack, enqueueMissingFeatures } from './features/analyze.js';
import { runGc } from './gc.js';
import { analyzeImportedTables, importUpload, scanLibrary, type WorkerContext } from './import.js';
import { organiseLibrary } from './organise.js';
import { reapTagWrites, TAG_WRITE_REAP_INTERVAL_MS, writeTrackTags } from './tag-write.js';
import { runDerivativeJob } from './transcode.js';
import { advanceSoulseekDownload } from './soulseek.js';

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
 * Registers every consumer. `import.upload` is the only queue that runs jobs in parallel: each
 * import hashes and parses tags, validates the full audio stream with ffmpeg (and re-encodes a
 * damaged FLAC once for repair) before one insert transaction per file. Up to
 * `MAX_PARALLEL_IMPORTS` (4) imports can run ffmpeg concurrently; `MEDIA_THREADS` caps each
 * process and `batch.ts` bounds the memory. `import.scan` walks a shared tree and `library.gc`
 * is a single sweep, so both stay at `batchSize: 1`; `tags.write` rewrites one file per job and
 * would only add write contention.
 */
export async function registerQueues(
  boss: PgBoss,
  ctx: WorkerContext,
  requestedConcurrency: number,
): Promise<RegisteredQueues> {
  const logger = ctx.logger;
  const effective = importConcurrency(requestedConcurrency);

  const sweepEnrichments = async (): Promise<void> => {
    await sweepMissingEnrichments(boss, ctx);
  };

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
        job.id,
      );
      await sweepEnrichments();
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
      await sweepEnrichments();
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

  await boss.work(QUEUES.libraryOrganise, { batchSize: 1 }, async (jobs) => {
    for (const job of jobs) {
      logger.info({ jobId: job.id }, 'library.organise');
      const outcome = await organiseLibrary(ctx);
      if (outcome.moved > 0) await analyzeImportedTables(ctx.sql);
      logger.info({ jobId: job.id, ...outcome }, 'library.organise finished');
    }
  });

  // Audio analysis is CPU-bound WASM work: one track at a time, whatever the import
  // concurrency is, and its jobs travel below priority 0 (sent with priority -1). The handler
  // itself is idempotent — a finished track is skipped before any decoding — so the sweep and
  // a restart may both re-send without recomputing anything.
  await boss.work<{ trackId: string }>(QUEUES.featuresAnalyze, { batchSize: 1 }, async (jobs) => {
    for (const job of jobs) {
      const outcome = await analyzeTrack(ctx, job.data.trackId, job.retryCount, JOB_RETRY_LIMIT);
      logger.info({ jobId: job.id, trackId: job.data.trackId, outcome }, 'features.analyze');
    }
  });

  await boss.work(QUEUES.libraryGc, { batchSize: 1 }, async (jobs) => {
    for (const job of jobs) {
      logger.info({ jobId: job.id }, 'library.gc');
      await runGc(ctx);
      // Lost `tags.write` jobs (enqueue failure, worker crash, the window between
      // rename() and the digest update) are re-sent from the row state.
      await requeueStaleTagWrites(boss, ctx);
      // The feature backfill resumes the same way: the sweep enqueues whatever has no
      // `done` row yet, so a worker restart never recomputes a finished track.
      await enqueueMissingFeatures(boss, ctx).catch((error: unknown) => {
        logger.warn({ err: error }, 'features backfill sweep failed');
      });
      // Existing libraries get their metadata backfilled automatically on the next GC as well
      // as at worker boot (ADR-0027).
      await sweepEnrichments();
    }
  });

  // Automatic metadata enrichment (ADR-0027): only registered while ENABLE_ENRICHMENT is on
  // (default). One job at a time because the shared guarded client is rate-limited to 1 req/s;
  // the handler itself is idempotent and the sweep re-sends anything still missing.
  if (ctx.config.enableEnrichment) {
    await boss.work<EnrichmentJobData>(
      QUEUES.enrichmentFetch,
      { batchSize: 1 },
      async (jobs) => {
        for (const job of jobs) {
          const outcome = await processEnrichmentJob(ctx, job.data);
          logger.info(
            {
              jobId: job.id,
              entityType: job.data.entityType,
              entityId: job.data.entityId,
              retryCount: job.retryCount,
              outcome,
            },
            'enrichment.fetch',
          );
        }
      },
    );
  }

  // On-demand lyrics fetch (ADR-0032): registered only while ENABLE_LYRICS is on (default). One
  // job at a time because the guarded provider client is rate-limited to 1 req/s; the handler is
  // idempotent and the API enqueues at most one job per track (singleton key).
  if (ctx.config.enableLyrics) {
    await boss.work<LyricsJobData>(QUEUES.lyricsFetch, { batchSize: 1 }, async (jobs) => {
      for (const job of jobs) {
        const outcome = await processLyricsJob(ctx, job.data);
        logger.info(
          {
            jobId: job.id,
            trackId: job.data.trackId,
            retryCount: job.retryCount,
            outcome,
          },
          'lyrics.fetch',
        );
      }
    });
  }

  // Soulseek acquisition is opt-in (ADR-0031). The job is a kick; the two-second sweep in
  // `server.ts`/`worker.ts` also advances every active row, so a lost job cannot strand a row.
  if (ctx.config.soulseekEnabled) {
    await boss.work<{ soulseekDownloadId?: string }>(
      QUEUES.soulseekDownload,
      { batchSize: 1 },
      async (jobs) => {
        for (const job of jobs) {
          if (!job.data.soulseekDownloadId) continue;
          logger.info(
            {
              jobId: job.id,
              downloadId: job.data.soulseekDownloadId,
              retryCount: job.retryCount,
            },
            'soulseek.download',
          );
          await advanceSoulseekDownload(ctx, job.data.soulseekDownloadId);
        }
      },
    );
  }

  // Transcode is opt-in (ADR-0021). Registering the consumer only when the operator enabled the
  // cache means a disabled worker does not poll a queue nothing enqueues, and a job left over from
  // an enabled run stays queued instead of being silently completed as a no-op. `batchSize: 1`:
  // imports already run ffmpeg decode validation and FLAC repair for up to four concurrent
  // files, so one derivative encode at a time keeps the extra CPU bounded beside them.
  if (ctx.config.TRANSCODE_ENABLED) {
    await boss.work<{ trackId: string; profile?: string }>(
      QUEUES.mediaDerivative,
      { batchSize: 1 },
      async (jobs) => {
        for (const job of jobs) {
          const outcome = await runDerivativeJob(ctx, job.data);
          logger.info(
            { jobId: job.id, trackId: job.data.trackId, retryCount: job.retryCount, ...outcome },
            'media.derivative',
          );
        }
      },
    );
  }

  return {
    imports,
    importConcurrency: effective,
    requestedConcurrency,
  };
}

/**
 * Runs the background enrichment backfill sweep when metadata enrichment is enabled (ADR-0027).
 * Shared by worker boot and the import/scan/GC handlers so every entry point sweeps the same way;
 * a sweep failure is logged and never fails the job that triggered it.
 */
export async function sweepMissingEnrichments(boss: PgBoss, ctx: WorkerContext): Promise<void> {
  if (!ctx.config.enableEnrichment) return;
  await enqueueMissingEnrichments(boss, ctx).catch((error: unknown) => {
    ctx.logger.warn({ err: error }, 'enrichment backfill sweep failed');
  });
}

export interface EnrichmentSweepTimer {
  /** Interval the periodic sweep runs on, in milliseconds. */
  readonly intervalMs: number;
  stop: () => void;
}

/**
 * Periodic retry sweep (ADR-0027): MusicBrainz can answer 503 globally for minutes, so a boot-only
 * or post-import sweep would leave the library stale until the six-hourly GC. Fifteen minutes is
 * the same bound as the `unavailable` attempt window; cached rows and fresh attempts make the
 * sweep a no-op when nothing is due.
 */
export const ENRICHMENT_SWEEP_INTERVAL_MS = 15 * 60 * 1000;

export function startEnrichmentSweep(
  boss: PgBoss,
  ctx: WorkerContext,
  intervalMs: number = ENRICHMENT_SWEEP_INTERVAL_MS,
): EnrichmentSweepTimer {
  const timer = setInterval(() => void sweepMissingEnrichments(boss, ctx), intervalMs);
  timer.unref?.();
  return { intervalMs, stop: () => clearInterval(timer) };
}

/**
 * Re-sends `tags.write` for the rows the reaper selected (ADR-0015 §4). Shared by the `library.gc`
 * handler and the reaper timer so the two paths cannot disagree about the payload or the state
 * they expect from the reaper.
 */
export async function requeueStaleTagWrites(boss: PgBoss, ctx: WorkerContext): Promise<void> {
  const reaped = await reapTagWrites(ctx);
  for (const item of reaped.requeued) {
    await boss
      .send(QUEUES.tagsWrite, { trackId: item.trackId, revision: item.revision })
      .catch((error: unknown) => {
        ctx.logger.warn({ err: error, trackId: item.trackId }, 'could not re-enqueue tags.write');
      });
  }
}

export interface TagWriteReaper {
  /** Interval the sweep runs on, in milliseconds. */
  readonly intervalMs: number;
  stop: () => void;
}

/**
 * Runs the `tags.write` reaper on its own schedule instead of only at boot and on the six-hourly
 * library GC. ADR-0015 §4 promises a stale `pending` row is re-enqueued after ten minutes, and
 * `docs/api/API.md` tells the client to poll until the status settles: a six-hour gap made that
 * promise false. `intervalMs` is injectable so a test can drive the timer without waiting.
 */
export function startTagWriteReaper(
  boss: PgBoss,
  ctx: WorkerContext,
  intervalMs: number = TAG_WRITE_REAP_INTERVAL_MS,
): TagWriteReaper {
  const timer = setInterval(() => {
    void requeueStaleTagWrites(boss, ctx).catch((error: unknown) => {
      ctx.logger.warn({ err: error }, 'tags.write reaper failed');
    });
  }, intervalMs);
  timer.unref?.();
  return { intervalMs, stop: () => clearInterval(timer) };
}
