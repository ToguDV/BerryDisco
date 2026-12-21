/**
 * Per-job batch execution for the worker.
 *
 * pg-boss hands a worker `batchSize` jobs at once. Without `perJobResults` the handler's return
 * value settles the whole batch: one throw marks every job in it as failed, so a single bad file
 * retries its healthy siblings. This module runs the batch with a bounded number of concurrent
 * handlers and reports each job's outcome independently ([ARCHITECTURE §5.1](../../../docs/ARCHITECTURE.md),
 * [ADR-0007](../../../docs/adr/0003-postgres-only-state.md)).
 *
 * `WORKER_CONCURRENCY` is both the batch size and the number of handlers allowed to run at the
 * same time; see `importConcurrency()` for the memory ceiling on top of it.
 */
import type { Job, JobResult } from 'pg-boss';
import type { LogEvent } from '@berrydisco/contracts';
import { JOB_RETRY_DELAY_SECONDS, JOB_RETRY_LIMIT } from '@berrydisco/db';

/**
 * Hard ceiling on concurrent import handlers, independent of `WORKER_CONCURRENCY`.
 *
 * Arithmetic (per in-flight import, worst case): ~1 MB streaming buffer for the assembled upload
 * (`assembleUpload` respects `drain`, so the file is never held in memory), ~4 KB header, a few MB
 * of parsed tags from `music-metadata`, and up to a 16 MB embedded cover decoded by sharp before it
 * is resized to a JPEG under 400 KB — 16 MB of compressed JPEG can be ~60 MB once decoded as RGB.
 * So ~70 MB per job, plus ~1 MB of SQL/pool overhead: 4 jobs ≈ 300 MB, which fits the 1 GB worker
 * limit in `deploy/docker-compose.yml` with room for libvips and the V8 heap. 16 jobs would need
 * ~1.1 GB and is not survivable on the 2 GB VPS in `docs/ops/DEPLOYMENT.md` §7.
 */
export const MAX_PARALLEL_IMPORTS = 4;

/** Clamp a requested `WORKER_CONCURRENCY` to something a small VPS can hold. */
export function importConcurrency(requested: number): number {
  if (!Number.isFinite(requested)) return 1;
  return Math.max(1, Math.min(Math.trunc(requested), MAX_PARALLEL_IMPORTS));
}

export interface BatchLogger {
  info: (obj: object, msg?: string) => void;
  warn: (obj: object, msg?: string) => void;
  error: (obj: object, msg?: string) => void;
}

export interface BatchJob<T> {
  id: string;
  data: T;
  retryCount: number;
  signal: AbortSignal;
}

/** Throwing from this handler means "retry this job"; it never affects its siblings. */
export type BatchJobHandler<T> = (job: BatchJob<T>) => Promise<unknown>;

export interface BatchHandlerOptions<T> {
  queue: string;
  /** Maximum handlers in flight for this queue, and the pg-boss batch size. */
  concurrency: number;
  handle: BatchJobHandler<T>;
  logger?: BatchLogger;
}

export interface BatchHandler<T> {
  /** Pass as `batchSize`; the handler settles at most this many jobs per batch. */
  readonly batchSize: number;
  /** Pass as the `work()` handler together with `{ perJobResults: true }`. */
  readonly handler: (jobs: Job<T>[]) => Promise<JobResult[]>;
  /** Handlers still running, including batches a forced shutdown abandoned. */
  readonly active: number;
  /** Highest `active` value observed; the concurrency limit is asserted against it in tests. */
  readonly peak: number;
  /**
   * Resolve once every handler has settled, or after `timeoutMs`. Stops taking new jobs because
   * pg-boss stops fetching before this is called (`offWork`), not because of anything here.
   */
  drain(timeoutMs: number): Promise<boolean>;
}

/**
 * Run `handle` over `jobs` with at most `concurrency` in flight. Resolves with one entry per job,
 * in input order. Never rejects: a handler error becomes `failed` for that job alone.
 */
export async function runBatch<T extends { id: string }>(
  jobs: T[],
  concurrency: number,
  handle: (job: T) => Promise<JobResult>,
): Promise<JobResult[]> {
  const results: JobResult[] = new Array(jobs.length);
  const limit = Math.max(1, Math.min(Math.trunc(concurrency) || 1, jobs.length));
  let next = 0;
  // Read and bump `next` without an await in between, so no two workers take the same index.
  const take = (): number | null => (next < jobs.length ? next++ : null);
  const run = async (): Promise<void> => {
    for (let index = take(); index !== null; index = take()) {
      const job = jobs[index]!;
      try {
        results[index] = await handle(job);
      } catch (error) {
        // `handle` is expected to settle per job; belt and braces so one job's rejection can never
        // reject the batch (or, in a batch of one, the process).
        results[index] = {
          id: job.id,
          status: 'failed',
          output: { error: error instanceof Error ? error.message : String(error) },
        };
      }
    }
  };
  await Promise.all(Array.from({ length: limit }, run));
  return results;
}

export function createBatchHandler<T>(options: BatchHandlerOptions<T>): BatchHandler<T> {
  const batchSize = Math.max(1, Math.trunc(options.concurrency) || 1);
  const inFlight = new Set<Promise<unknown>>();
  let active = 0;
  let peak = 0;
  const logger = options.logger;

  const settleOne = async (job: Job<T>): Promise<JobResult> => {
    const startedAt = performance.now();
    try {
      const output = await options.handle({
        id: job.id,
        data: job.data,
        retryCount: job.retryCount,
        signal: job.signal,
      });
      logger?.info(
        {
          jobId: job.id,
          queue: options.queue,
          outcome: 'completed',
          retryCount: job.retryCount,
          durationMs: Math.round(performance.now() - startedAt),
        },
        'job finished',
      );
      return { id: job.id, status: 'completed', output: output ?? undefined };
    } catch (error) {
      // Retry this job only: pg-boss fails it, honours the queue's backoff, and leaves the rest of
      // the batch completed. A terminal failure never reaches this branch — the handlers record it
      // in `import_jobs` / `tracks.tag_write_status` and return normally.
      const durationMs = Math.round(performance.now() - startedAt);
      const attempts = job.retryCount + 1;
      const errorCode = jobErrorCode(error);
      if (job.retryCount < JOB_RETRY_LIMIT) {
        // pg-boss's backoff randomises inside `retryDelay * 2^(retryCount+1)` seconds; report the
        // nominal delay on the same schedule.
        const delayMs = JOB_RETRY_DELAY_SECONDS * 1000 * 2 ** Math.min(16, job.retryCount);
        logger?.warn(
          {
            event: 'job.retry' satisfies LogEvent,
            queue: options.queue,
            jobId: job.id,
            attempt: attempts,
            delayMs,
            errorCode,
            retryCount: job.retryCount,
            durationMs,
            err: error,
          },
          'job failed; retrying this job only',
        );
      } else {
        logger?.error(
          {
            event: 'job.dead_letter' satisfies LogEvent,
            queue: options.queue,
            jobId: job.id,
            attempts,
            errorCode,
            retryCount: job.retryCount,
            durationMs,
            err: error,
          },
          'job failed permanently',
        );
      }
      return {
        id: job.id,
        status: 'failed',
        output: { error: error instanceof Error ? error.message : String(error) },
      };
    }
  };

  const track = (work: Promise<JobResult>): Promise<JobResult> => {
    active += 1;
    peak = Math.max(peak, active);
    const settled = work.finally(() => {
      active -= 1;
      inFlight.delete(settled);
    });
    inFlight.add(settled);
    return settled;
  };

  const handler = async (jobs: Job<T>[]): Promise<JobResult[]> => {
    try {
      return await runBatch(jobs, batchSize, (job) => track(settleOne(job)));
    } catch (error) {
      // A bug in the runner itself must not kill the process or leave the batch active until
      // `expireInSeconds`. Fail each job so they are retried individually.
      logger?.error({ queue: options.queue, err: error, jobIds: jobs.map((job) => job.id) }, 'batch runner failed');
      return jobs.map((job) => ({
        id: job.id,
        status: 'failed' as const,
        output: { error: 'batch_runner_error' },
      }));
    }
  };

  return {
    batchSize,
    handler,
    get active() {
      return active;
    },
    get peak() {
      return peak;
    },
    async drain(timeoutMs: number): Promise<boolean> {
      if (inFlight.size === 0) return true;
      let timer: NodeJS.Timeout | undefined;
      try {
        const deadline = new Promise<false>((resolve) => {
          timer = setTimeout(() => resolve(false), Math.max(0, timeoutMs));
          timer.unref?.();
        });
        const settled = Promise.allSettled([...inFlight]).then(() => true as const);
        return await Promise.race([settled, deadline]);
      } finally {
        if (timer) clearTimeout(timer);
      }
    },
  };
}

/** Stable error code for a failed job log: the thrown error's `code` when it has one. */
function jobErrorCode(error: unknown): string {
  if (error && typeof error === 'object' && 'code' in error) {
    const code = (error as { code?: unknown }).code;
    if (typeof code === 'string' && code.length > 0) return code;
  }
  return 'job_failed';
}
