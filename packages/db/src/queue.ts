import { PgBoss } from 'pg-boss';

export const QUEUES = {
  importUpload: 'import.upload',
  importScan: 'import.scan',
  tagsWrite: 'tags.write',
  libraryGc: 'library.gc',
  /** `organise library` apply. Computed in the worker, never on the request path. */
  libraryOrganise: 'library.organise',
  /** Transcode cache producer (ADR-0021). Registered by the worker only when enabled. */
  mediaDerivative: 'media.derivative',
  /** M4 audio analysis (ADR-0012): low-priority, resumable backfill; priority -1 at send. */
  featuresAnalyze: 'features.analyze',
  /** Background MusicBrainz enrichment (ADR-0027): registered only when ENABLE_ENRICHMENT is on. */
  enrichmentFetch: 'enrichment.fetch',
  /** Kick for one Soulseek download (ADR-0031): registered only when SOULSEEK_ENABLED is on. */
  soulseekDownload: 'soulseek.download',
  /** On-demand lyrics fetch (ADR-0032): registered only when ENABLE_LYRICS is on. */
  lyricsFetch: 'lyrics.fetch',
} as const;

export type QueueName = (typeof QUEUES)[keyof typeof QUEUES];

export const JOB_RETRY_LIMIT = 3;
export const JOB_RETRY_DELAY_SECONDS = 30;

export interface BossLogger {
  info: (obj: object, msg?: string) => void;
  warn: (obj: object, msg?: string) => void;
  error: (obj: object, msg?: string) => void;
}

/**
 * Queues a deployment creates. `media.derivative` exists only when the transcode cache is enabled
 * (ADR-0021), `enrichment.fetch` only when metadata enrichment is enabled (ADR-0027),
 * `soulseek.download` only when Soulseek acquisition is enabled (ADR-0031) and `lyrics.fetch`
 * only when lyrics are enabled (ADR-0032): creating an always-empty queue is the drift the
 * runtime test in `apps/worker/src/runtime.test.ts` exists to prevent.
 */
export function enabledQueues(
  transcodeEnabled: boolean,
  enrichmentEnabled: boolean,
  soulseekEnabled = false,
  lyricsEnabled = false,
): QueueName[] {
  return (Object.values(QUEUES) as QueueName[]).filter((queue) => {
    if (queue === QUEUES.mediaDerivative && !transcodeEnabled) return false;
    if (queue === QUEUES.enrichmentFetch && !enrichmentEnabled) return false;
    if (queue === QUEUES.soulseekDownload && !soulseekEnabled) return false;
    if (queue === QUEUES.lyricsFetch && !lyricsEnabled) return false;
    return true;
  });
}

export interface BossOptions {
  schema?: string;
  /** Queues to create at boot; defaults to every name in `QUEUES`. */
  queues?: readonly QueueName[];
}

export async function startBoss(
  connectionString: string,
  logger?: BossLogger,
  options: BossOptions = {},
): Promise<PgBoss> {
  const boss = new PgBoss({
    connectionString,
    schema: options.schema ?? 'pgboss',
    application_name: 'berrydisco',
    max: 5,
  });

  boss.on('error', (error: Error) => {
    logger?.error({ err: error }, 'pg-boss error');
  });

  await boss.start();
  for (const queue of options.queues ?? (Object.values(QUEUES) as QueueName[])) {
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
  /** `tags.write`: the track whose file tags must be rewritten. `lyrics.fetch`: the track to look up. */
  trackId?: string;
  /** `tags.write`: value of `tracks.tag_write_revision` at PATCH time. */
  revision?: number;
  /** `media.derivative`: derivative profile name, e.g. `aac-160`. */
  profile?: string;
  /** `enrichment.fetch`: entity whose stored names are looked up on MusicBrainz (ADR-0027). */
  entityType?: 'artist' | 'album' | 'track';
  entityId?: string;
  /** `soulseek.download`: the download record whose state the worker should advance (ADR-0031). */
  soulseekDownloadId?: string;
}
