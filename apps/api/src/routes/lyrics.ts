import type { FastifyInstance } from 'fastify';
import { QUEUES } from '@berrydisco/db';
import {
  clearLyricsAttempt,
  getLyricsSource,
  getTrackLyrics,
  getTrackLyricsAttempt,
  isLyricsAttemptFresh,
  LyricsNotFoundError,
  LyricsUnavailableError,
  presentTrackLyrics,
  recordLyricsAttempt,
  storeTrackLyricsIfTrackExists,
  type StoredLyrics,
} from '@berrydisco/lyrics';
import type { AppContext } from '../context.js';
import { consume, parseUuidParam, requireAuth } from '../context.js';
import { errors } from '../lib/errors.js';

function lyricsDisabled() {
  return errors.notFound('Lyrics are disabled on this server.', { reason: 'lyrics_disabled' });
}

function lyricsNotFound() {
  return errors.notFound('No lyrics were found for this track.', { reason: 'lyrics_not_found' });
}

function lyricsUnavailable() {
  return errors.notFound('The lyrics provider did not answer recently.', {
    reason: 'lyrics_unavailable',
  });
}

function lyricsPending() {
  return errors.notFound('Lyrics for this track are being fetched.', { reason: 'lyrics_pending' });
}

export function registerLyricsRoutes(app: FastifyInstance, ctx: AppContext): void {
  // Cache read only: the request path never performs an outbound call (ADR-0032). A miss
  // enqueues one deduplicated `lyrics.fetch` job and answers 404 `lyrics_pending`; the client
  // polls this route until the worker stores the row or an attempt window applies.
  app.get('/tracks/:trackId/lyrics', async (request, reply) => {
    requireAuth(request);
    if (!ctx.config.enableLyrics) throw lyricsDisabled();
    const id = parseUuidParam((request.params as { trackId: string }).trackId, 'track');

    const stored = await getTrackLyrics(ctx.sql, id);
    if (stored) return reply.code(200).send(presentTrackLyrics(stored));

    const source = await getLyricsSource(ctx.sql, id);
    if (!source) {
      throw errors.notFound('The requested track does not exist.', { resource: 'track', id });
    }
    const attempt = await getTrackLyricsAttempt(ctx.sql, id);
    if (
      attempt?.outcome === 'not_found' &&
      isLyricsAttemptFresh('not_found', attempt.attemptedAt)
    ) {
      throw lyricsNotFound();
    }
    if (
      attempt?.outcome === 'unavailable' &&
      isLyricsAttemptFresh('unavailable', attempt.attemptedAt)
    ) {
      throw lyricsUnavailable();
    }
    await ctx.enqueue(QUEUES.lyricsFetch, { trackId: id }, { singletonKey: `lyrics:${id}` });
    throw lyricsPending();
  });

  // Manual refresh: the only route that performs a lookup synchronously, mirroring the three
  // enrichment refresh routes. Shares the 10/min per-account refresh bucket.
  app.post('/tracks/:trackId/lyrics/refresh', async (request, reply) => {
    requireAuth(request);
    if (!ctx.config.enableLyrics) throw lyricsDisabled();
    const id = parseUuidParam((request.params as { trackId: string }).trackId, 'track');
    consume(ctx, `lyrics:${request.auth!.userId}`, 10, 60);

    const source = await getLyricsSource(ctx.sql, id);
    if (!source) {
      throw errors.notFound('The requested track does not exist.', { resource: 'track', id });
    }
    if (!ctx.lyricsFetcher) throw errors.unavailable('Lyrics fetching is not configured.');

    const fetchedAt = new Date();
    try {
      const result = await ctx.lyricsFetcher.lookup(source);
      const stored = await storeTrackLyricsIfTrackExists(ctx.sql, id, result, fetchedAt);
      if (!stored) {
        throw errors.notFound('The requested track does not exist.', { resource: 'track', id });
      }
      await clearLyricsAttempt(ctx.sql, id);
      const payload: StoredLyrics = {
        trackId: id,
        source: result.source,
        providerId: result.providerId,
        instrumental: result.instrumental,
        plainLyrics: result.plainLyrics,
        syncedLyrics: result.syncedLyrics,
        fetchedAt: fetchedAt.toISOString(),
      };
      return reply.code(200).send(presentTrackLyrics(payload));
    } catch (error) {
      if (error instanceof LyricsNotFoundError) {
        await recordLyricsAttempt(ctx.sql, id, 'not_found');
        request.log.info({ trackId: id }, 'lyrics lookup found no provider match');
        throw lyricsNotFound();
      }
      if (error instanceof LyricsUnavailableError) {
        await recordLyricsAttempt(ctx.sql, id, 'unavailable');
        // Never log the outbound URL, query string or upstream body; only stable identifiers.
        request.log.warn({ trackId: id, reason: error.reason }, 'lyrics lookup unavailable');
        throw errors.unavailable('Lyrics provider did not answer.');
      }
      throw error;
    }
  });
}
