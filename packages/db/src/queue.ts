import { PgBoss } from 'pg-boss';

export const QUEUES = {
  importUpload: 'import.upload',
  importScan: 'import.scan',
  tagsWrite: 'tags.write',
  libraryGc: 'library.gc',
  /** M4 audio analysis (ADR-0012): low-priority, resumable backfill; priority -1 at send. */
  featuresAnalyze: 'features.analyze',
} as const;

export type QueueName = (typeof QUEUES)[keyof typeof QUEUES];

export const JOB_RETRY_LIMIT = 3;
export const JOB_RETRY_DELAY_SECONDS = 30;

export interface BossLogger {
  info: (obj: object, msg?: string) => void;
  warn: (obj: object, msg?: string) => void;
  error: (obj: object, msg?: string) => void;
}

export async function startBoss(
  connectionString: string,
  logger?: BossLogger,
  schema = 'pgboss',
): Promise<PgBoss> {
  const boss = new PgBoss({
    connectionString,
    schema,
    application_name: 'berrydisco',
    max: 5,
  });

  boss.on('error', (error: Error) => {
    logger?.error({ err: error }, 'pg-boss error');
  });

  await boss.start();
  for (const queue of Object.values(QUEUES)) {
    await boss.createQueue(queue, {
      retryLimit: JOB_RETRY_LIMIT,
      retryDelay: JOB_RETRY_DELAY_SECONDS,
      retryBackoff: true,
      expireInSeconds: 60 * 60,
      deleteAfterSeconds: 3 * 24 * 60 * 60,
    });
  }
  return boss;
}

export interface JobEnvelope {
  importId?: string;
  uploadId?: string;
  scanRoot?: string;
  reason?: string;
  /** `tags.write`: the track whose file tags must be rewritten. */
  trackId?: string;
  /** `tags.write`: value of `tracks.tag_write_revision` at PATCH time. */
  revision?: number;
}
