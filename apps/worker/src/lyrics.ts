/**
 * On-demand lyrics fetch (ADR-0032). One `lyrics.fetch` job looks up one track's stored title,
 * credited artist and duration on the public lyrics providers (LRCLIB primary, lyrics.ovh
 * fallback) through the guarded client and caches the answer in `track_lyrics`. The job never
 * runs on the request path: the API enqueues it on a cache miss and answers `lyrics_pending`.
 *
 * The job is idempotent. A cached row is skipped; a deleted track finishes without a write; a
 * provider miss records a `not_found` attempt (suppressed 30 days); an upstream failure records an
 * `unavailable` attempt (suppressed 15 minutes) and throws so pg-boss retries with its backoff.
 */
import {
  clearLyricsAttempt,
  createLyricsFetcher,
  getLyricsSource,
  getTrackLyrics,
  LyricsNotFoundError,
  LyricsUnavailableError,
  recordLyricsAttempt,
  storeTrackLyricsIfTrackExists,
  type LyricsFetcher,
} from '@berrydisco/lyrics';
import type { WorkerContext } from './import.js';

export interface LyricsJobData {
  trackId: string;
}

export type LyricsJobOutcome = 'stored' | 'skipped-cached' | 'not_found' | 'missing-track';

export interface LyricsJobDeps {
  /** Test seam; production builds one guarded provider chain per worker process. */
  fetcher?: LyricsFetcher;
  now?: () => Date;
}

let processFetcher: { contact: string; fetcher: LyricsFetcher } | null = null;

function defaultFetcher(contact: string, logger: WorkerContext['logger']): LyricsFetcher {
  if (!processFetcher || processFetcher.contact !== contact) {
    processFetcher = {
      contact,
      fetcher: createLyricsFetcher({
        contact,
        onWarning: (warning) => logger.warn({ ...warning }, 'lyrics provider unavailable'),
      }),
    };
  }
  return processFetcher.fetcher;
}

export async function processLyricsJob(
  ctx: WorkerContext,
  data: LyricsJobData,
  deps: LyricsJobDeps = {},
): Promise<LyricsJobOutcome> {
  const now = deps.now ?? (() => new Date());
  if (await getTrackLyrics(ctx.sql, data.trackId)) {
    await clearLyricsAttempt(ctx.sql, data.trackId);
    return 'skipped-cached';
  }
  const source = await getLyricsSource(ctx.sql, data.trackId);
  if (!source) {
    await clearLyricsAttempt(ctx.sql, data.trackId);
    return 'missing-track';
  }
  const fetcher = deps.fetcher ?? defaultFetcher(ctx.config.enrichmentContact, ctx.logger);
  try {
    const result = await fetcher.lookup(source);
    const stored = await storeTrackLyricsIfTrackExists(ctx.sql, data.trackId, result, now());
    await clearLyricsAttempt(ctx.sql, data.trackId);
    if (!stored) {
      ctx.logger.info({ trackId: data.trackId }, 'lyrics.fetch track disappeared before store');
      return 'missing-track';
    }
    ctx.logger.info({ trackId: data.trackId, source: result.source }, 'lyrics.fetch stored');
    return 'stored';
  } catch (error) {
    if (error instanceof LyricsNotFoundError) {
      await recordLyricsAttempt(ctx.sql, data.trackId, 'not_found', now());
      ctx.logger.info({ trackId: data.trackId }, 'lyrics.fetch not_found');
      return 'not_found';
    }
    if (error instanceof LyricsUnavailableError) {
      await recordLyricsAttempt(ctx.sql, data.trackId, 'unavailable', now());
      ctx.logger.warn(
        { trackId: data.trackId, reason: error.reason },
        'lyrics.fetch unavailable',
      );
    }
    throw error;
  }
}
