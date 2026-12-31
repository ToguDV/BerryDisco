import type { FastifyInstance } from 'fastify';
import {
  API_VERSION,
  CAPABILITIES,
  SERVER_VERSION,
  statsQuerySchema,
  yearInReviewQuerySchema,
  type AlbumStatsList,
  type ArtistStatsList,
  type LogEvent,
  type ServerInfo,
  type ServerStats,
  type TrackStatsList,
  type YearInReviewStats,
} from '@berrydisco/contracts';
import type { AppContext } from '../context.js';
import { clientIp, consume, parseQuery, requireAuth } from '../context.js';
import { errors } from '../lib/errors.js';
import { sendJson } from '../lib/etag.js';
import { probeDataDir } from '../lib/storage-probe.js';
import { nowIso } from '../lib/time.js';
import { countInFlightImportJobs, pingDatabase } from '../repositories/health.js';
import { statsForServer } from '../repositories/play-events.js';
import {
  albumStats,
  artistStats,
  trackStats,
  yearInReviewStats,
} from '../repositories/stats.js';

export function registerServerRoutes(app: FastifyInstance, ctx: AppContext): void {
  app.get('/health', { config: { public: true } }, async (request, reply) => {
    consume(ctx, `health:${clientIp(request)}`, 60, 60);
    reply.header('cache-control', 'no-store');
    return reply.code(200).send({
      status: 'ok',
      version: SERVER_VERSION,
      uptimeSec: Math.floor(process.uptime()),
      time: nowIso(),
    });
  });

  app.get('/health/ready', async (request, reply) => {
    requireAuth(request);
    consume(ctx, `ready:${request.auth!.userId}`, 60, 60);
    reply.header('cache-control', 'no-store');

    const checks: Record<string, { status: string; latencyMs?: number; detail?: string }> = {};
    let degraded = false;
    const started = performance.now();
    try {
      await pingDatabase(ctx.sql);
      checks.database = { status: 'up', latencyMs: Math.round(performance.now() - started) };
    } catch {
      degraded = true;
      checks.database = { status: 'down', detail: 'database unreachable' };
    }

    try {
      // OBSERVABILITY §5: a real write-and-unlink probe, not an `access(W_OK)` check.
      await probeDataDir(ctx.config.dataDir);
      checks.storage = { status: 'up' };
    } catch {
      degraded = true;
      checks.storage = { status: 'down', detail: 'data directory is not writable' };
    }

    let queued = 0;
    try {
      queued = await countInFlightImportJobs(ctx.sql);
      checks.jobs = { status: 'up' };
    } catch {
      degraded = true;
      checks.jobs = { status: 'down', detail: 'job table unreachable' };
    }

    if (degraded) {
      const readinessChecks = { ...checks, jobs: { ...checks.jobs, queued } };
      request.log.warn(
        { event: 'ready.failed' satisfies LogEvent, checks: readinessChecks },
        'ready.failed',
      );
      throw errors.unavailable('One or more dependencies are not ready.', {
        readiness: {
          status: 'degraded',
          checks: readinessChecks,
        },
      });
    }

    return reply.code(200).send({
      status: 'ready',
      version: SERVER_VERSION,
      time: nowIso(),
      checks: { ...checks, jobs: { ...checks.jobs, queued } },
    });
  });

  app.get('/server/info', async (_request, reply) => {
    const info: ServerInfo = {
      name: ctx.config.SERVER_NAME,
      version: SERVER_VERSION,
      apiVersion: API_VERSION,
      capabilities: [
        ...CAPABILITIES,
        // M4 capability, advertised only when the operator enabled the cache (ADR-0021). A client
        // that sees it may expect ALAC/APE/WMA/DSD to be accepted and streamed as a derivative.
        ...(ctx.config.TRANSCODE_ENABLED ? ['transcode.cache'] : []),
        // MusicBrainz enrichment (ADR-0024), enabled by default (ADR-0026): advertised while
        // ENABLE_ENRICHMENT is on; `ENABLE_ENRICHMENT=false` omits it.
        ...(ctx.config.enableEnrichment ? ['enrichment.musicbrainz'] : []),
        // Song lyrics (ADR-0032), enabled by default: advertised while ENABLE_LYRICS is on;
        // `ENABLE_LYRICS=false` omits it.
        ...(ctx.config.enableLyrics ? ['lyrics'] : []),
        // Opt-in Soulseek acquisition (ADR-0031): advertised only while SOULSEEK_ENABLED is on.
        ...(ctx.config.soulseekEnabled ? ['soulseek'] : []),
      ],
      limits: {
        maxUploadBytes: ctx.config.maxUploadBytes,
        allowedCodecs: ctx.config.allowedCodecs,
        maxTrackDurationSec: ctx.config.maxTrackDurationSec,
      },
      features: {
        uploadResume: true,
        dedupeBySha256: true,
        rangeStreaming: true,
        transcodeCache: ctx.config.TRANSCODE_ENABLED,
        smartCollections: true,
        playbackEvents: true,
        search: true,
        statsDetail: true,
        multiDeviceResume: true,
        externalEnrichment: ctx.config.enableEnrichment,
        lyrics: ctx.config.enableLyrics,
        recommendations: true,
        totp: false,
        soulseek: ctx.config.soulseekEnabled,
      },
    };
    return reply.code(200).send(info);
  });

  app.get('/server/stats', async (request, reply) => {
    requireAuth(request);
    const stats = await statsForServer(ctx.sql);
    const body: ServerStats = { ...stats, generatedAt: nowIso() };
    // generatedAt changes every request; the validator must not.
    return sendJson(request, reply, body, 200, stats);
  });

  app.get('/server/stats/tracks', async (request, reply) => {
    requireAuth(request);
    const query = parseQuery(statsQuerySchema, request.query);
    const result = await trackStats(ctx.sql, query);
    const body: TrackStatsList = { ...result, generatedAt: nowIso() };
    return sendJson(request, reply, body, 200, result);
  });

  app.get('/server/stats/albums', async (request, reply) => {
    requireAuth(request);
    const query = parseQuery(statsQuerySchema, request.query);
    const result = await albumStats(ctx.sql, query);
    const body: AlbumStatsList = { ...result, generatedAt: nowIso() };
    return sendJson(request, reply, body, 200, result);
  });

  app.get('/server/stats/artists', async (request, reply) => {
    requireAuth(request);
    const query = parseQuery(statsQuerySchema, request.query);
    const result = await artistStats(ctx.sql, query);
    const body: ArtistStatsList = { ...result, generatedAt: nowIso() };
    return sendJson(request, reply, body, 200, result);
  });

  app.get('/server/stats/year-in-review', async (request, reply) => {
    requireAuth(request);
    const query = parseQuery(yearInReviewQuerySchema, request.query);
    const year = query.year ?? new Date().getUTCFullYear();
    const result = await yearInReviewStats(ctx.sql, year);
    const body: YearInReviewStats = { ...result, generatedAt: nowIso() };
    return sendJson(request, reply, body, 200, result);
  });
}
