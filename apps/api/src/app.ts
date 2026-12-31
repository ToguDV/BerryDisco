import { mkdir } from 'node:fs/promises';
import Fastify, { type FastifyError, type FastifyInstance } from 'fastify';
import cors from '@fastify/cors';
import multipart from '@fastify/multipart';
import { ZodError } from 'zod';
import { uuidv7 } from '@berrydisco/db';
import type { LogEvent } from '@berrydisco/contracts';
import type { AppContext, EnqueueFn } from './context.js';
import { consume, createContext } from './context.js';
import type { AppConfig } from './config.js';
import type { ErrorCode } from '@berrydisco/contracts';
import type { Sql } from '@berrydisco/db';
import { createAuthService, type AuthService } from './lib/auth.js';
import { ApiError, errors, zodToDetails } from './lib/errors.js';
import { redactError, redactRequest } from '@berrydisco/redact';
import { RateLimiter } from './lib/rate-limit.js';
import { createFallbackEnricher, type Enricher } from '@berrydisco/enrichment';
import { createLyricsFetcher, type LyricsFetcher } from '@berrydisco/lyrics';
import { createSlskdClient, type SoulseekClient } from '@berrydisco/soulseek';
import { registerAuthRoutes } from './routes/auth.js';
import { registerBrowseRoutes } from './routes/browse.js';
import { registerCollectionRoutes } from './routes/collections.js';
import { registerEnrichmentRoutes } from './routes/enrichment.js';
import { registerLyricsRoutes } from './routes/lyrics.js';
import { registerPlaybackRoutes } from './routes/playback.js';
import { registerMetricsRoute } from './routes/metrics.js';
import { registerOrganiseRoutes } from './routes/organise.js';
import { registerPlaylistRoutes } from './routes/playlists.js';
import { registerRecommendationRoutes } from './routes/recommendations.js';
import { registerSearchRoutes } from './routes/search.js';
import { registerSoulseekRoutes } from './routes/soulseek.js';
import { registerServerRoutes } from './routes/server.js';
import { registerStreamRoutes } from './routes/stream.js';
import { registerTrackRoutes } from './routes/tracks.js';
import { registerUploadRoutes } from './routes/uploads.js';

export interface BuildAppOptions {
  sql: Sql;
  config: AppConfig;
  enqueue?: EnqueueFn;
  /** Optional injected enricher; tests use a fake, production builds the MusicBrainz client. */
  enricher?: Enricher;
  /** Optional injected lyrics provider chain; tests use a fake, production builds LRCLIB → lyrics.ovh. */
  lyricsFetcher?: LyricsFetcher;
  /** Optional injected slskd client; tests use a fake, production builds the HTTP client. */
  soulseek?: SoulseekClient;
  logger?: boolean;
  /**
   * Destination for pino output. The security suite injects a capturing stream so
   * SEC-25/SEC-26 can assert on the real log lines (TESTING §3.2 `captureLogs()`).
   */
  loggerStream?: { write: (chunk: string) => void };
}

const REQUEST_ID_RE = /^[A-Za-z0-9._:-]{8,128}$/;

/** Append one field name to the reply's `Vary` header without dropping existing values. */
function appendVary(reply: { getHeader(name: string): unknown; header(name: string, value: string): unknown }, field: string): void {
  const current = reply.getHeader('vary');
  const values = (Array.isArray(current) ? current.join(',') : String(current ?? ''))
    .split(',')
    .map((value) => value.trim())
    .filter(Boolean);
  if (values.some((value) => value === '*' || value.toLowerCase() === field.toLowerCase())) return;
  reply.header('vary', [...values, field].join(', '));
}

function genRequestId(headers: Record<string, string | string[] | undefined>): string {
  const inbound = headers['x-request-id'];
  const value = Array.isArray(inbound) ? inbound[0] : inbound;
  if (value && REQUEST_ID_RE.test(value)) return value;
  return uuidv7();
}

function errorEnvelope(
  request: { id: string },
  code: ErrorCode,
  message: string,
  details?: unknown,
): { error: { code: ErrorCode; message: string; details?: unknown; requestId: string } } {
  return {
    error: {
      code,
      message,
      ...(details === undefined ? {} : { details }),
      requestId: request.id,
    },
  };
}

export async function buildApp(options: BuildAppOptions): Promise<FastifyInstance> {
  const { sql, config } = options;
  const auth = await createAuthService(sql, config);
  const limiter = new RateLimiter();
  const enqueue: EnqueueFn = options.enqueue ?? (async () => null);
  let logEnrichmentWarning: (warning: {
    entityType: string;
    stage: string;
    reason: string;
  }) => void = () => undefined;
  let logLyricsWarning: (warning: { stage: string; reason: string }) => void = () => undefined;
  const enricher = config.enableEnrichment
    ? (options.enricher ??
      createFallbackEnricher({
        contact: config.enrichmentContact,
        onWarning: (warning) => logEnrichmentWarning(warning),
      }))
    : undefined;
  const lyricsFetcher = config.enableLyrics
    ? (options.lyricsFetcher ??
      createLyricsFetcher({
        contact: config.enrichmentContact,
        onWarning: (warning) => logLyricsWarning(warning),
      }))
    : undefined;
  const soulseek = config.soulseekEnabled
    ? (options.soulseek ??
      createSlskdClient({
        baseUrl: config.soulseekBaseUrl ?? '',
        ...(config.soulseekApiKey ? { apiKey: config.soulseekApiKey } : {}),
      }))
    : undefined;
  const ctx: AppContext = createContext(
    sql,
    config,
    auth,
    limiter,
    enqueue,
    enricher,
    soulseek,
    lyricsFetcher,
  );

  await mkdir(ctx.libraryRoot, { recursive: true });
  await mkdir(ctx.inboxRoot, { recursive: true });
  await mkdir(`${ctx.derivedRoot}/cover`, { recursive: true });

  const app = Fastify({
    logger:
      options.logger === false || config.LOG_LEVEL === 'silent'
        ? false
        : {
            level: config.LOG_LEVEL,
            redact: {
              paths: [
                'req.headers.authorization',
                'req.headers.cookie',
                'req.headers["idempotency-key"]',
                'req.body.password',
                'req.body.refreshToken',
              ],
              censor: '[redacted]',
            },
            // SEC-25/SEC-26: the query string never reaches the log, on every
            // path — matched route, 404, redirect or error — because the
            // redaction happens in the serializer, not in a handler.
            serializers: { req: redactRequest, err: redactError },
            base: { service: 'berrydisco-api' },
            ...(options.loggerStream ? { stream: options.loggerStream } : {}),
          },
    trustProxy: config.TRUST_PROXY,
    genReqId: (req) => genRequestId(req.headers),
    requestIdHeader: 'x-request-id',
    bodyLimit: 1024 * 1024,
    // Router guard against absurd path segments (SECURITY §7.5). 2048 keeps the
    // bound while letting the handlers' own UUID validation answer the documented
    // 400 for over-long fuzzed ids instead of Fastify's undocumented 414.
    routerOptions: { maxParamLength: 2048 },
    exposeHeadRoutes: false,
    // SECURITY §7.5 Limits and timeouts. Fastify leaves requestTimeout at 0 (no
    // deadline) and keeps Node's 60 s headersTimeout; both are documented bounds
    // and are installed here. Node enforces requestTimeout per server, not per
    // route, so the chunk PUT shares the 30 s bound.
    keepAliveTimeout: 72_000,
    requestTimeout: 30_000,
    pluginTimeout: 10_000,
  });
  // The enricher is built before Fastify (it is injected into the context); this late-bound
  // callback gives it the app logger without ever logging a URL, article title or upstream body.
  logEnrichmentWarning = (warning) =>
    app.log.warn({ ...warning }, 'enrichment provider unavailable');
  logLyricsWarning = (warning) => app.log.warn({ ...warning }, 'lyrics provider unavailable');
  // `headersTimeout` is a Node http.Server property (Fastify does not accept it in
  // its options). 10 s bounds Slowloris header dribbling (SECURITY §7.5); Node
  // requires it to be <= requestTimeout when both are non-zero.
  app.server.headersTimeout = 10_000;
  // Node's default 16 KiB header cap is below the largest documented request:
  // a 200-id delete batch URL is ~8 KB on its own. 64 KiB covers every
  // documented request with room to spare while still bounding per-connection
  // header buffering (SECURITY §7.5). Larger requests answer 431 before routing;
  // contract-sized oversized lists (101 ids) still answer the app's 400 envelope.
  (app.server as unknown as { maxHeaderSize: number }).maxHeaderSize = 64 * 1024;

  app.decorate('berryRoutes', [] as { method: string; url: string }[]);
  app.addHook('onRoute', (route) => {
    const methods = Array.isArray(route.method) ? route.method : [route.method];
    for (const method of methods) {
      if (method === 'HEAD') continue;
      app.berryRoutes.push({ method, url: route.url });
    }
  });

  await app.register(multipart, {
    limits: {
      // One byte of headroom over the cap so the route's counting stream — not
      // busboy's silent truncation — decides whether the file is too large.
      // Truncating at the cap turns an oversize upload into a short file and a
      // `202`, which is silent data corruption (SEC-13). See POST /imports.
      fileSize: config.maxUploadBytes + 1,
      files: 1,
      fields: 10,
      parts: 20,
    },
    throwFileSizeLimit: true,
  });

  if (config.corsOrigins.length > 0) {
    await app.register(cors, {
      origin: config.corsOrigins,
      credentials: false,
      methods: ['GET', 'HEAD', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS'],
      allowedHeaders: [
        'authorization',
        'content-type',
        'idempotency-key',
        'content-range',
        'range',
        'if-none-match',
        'if-range',
      ],
      exposedHeaders: [
        'accept-ranges',
        'etag',
        'x-request-id',
        'idempotent-replay',
        'retry-after',
        'content-range',
        'x-berry-audio-source',
        'x-berry-transcode-profile',
      ],
      maxAge: 600,
    });
  }

  registerAuthGate(app, ctx, auth);

  app.addHook('onRequest', async (request, reply) => {
    reply.header('x-request-id', request.id);
    reply.header('x-content-type-options', 'nosniff');
    reply.header('x-frame-options', 'DENY');
    reply.header('referrer-policy', 'no-referrer');
    reply.header('permissions-policy', 'interest-cohort=()');
    reply.header('cross-origin-resource-policy', 'same-origin');
    // SECURITY §7.1: every cacheable response varies on Authorization so a shared proxy
    // cannot serve one account's body to another. @fastify/cors already wrote `Origin` on
    // this reply (its hook is registered earlier); append rather than overwrite it.
    appendVary(reply, 'Authorization');
  });

  // Prometheus series (docs/ops/OBSERVABILITY.md §6). The route is registered
  // only when METRICS_ENABLED is true, but recording is unconditional: enabling
  // the flag needs a restart either way, and a branch on every response to save
  // one map update is not worth the divergence between the two modes.
  app.addHook('onResponse', async (request, reply) => {
    const route = request.routeOptions.url;
    // Match only registered templates. A 404 for an arbitrary path must not
    // become a label, or a scanner forks the series count into the thousands.
    if (!route || !route.startsWith('/api/v1') || request.method === 'HEAD') return;
    const method = request.method;
    ctx.metrics.increment('berrydisco_http_requests_total', {
      method,
      route,
      status: String(reply.statusCode),
    });
    ctx.metrics.observe(
      'berrydisco_http_request_duration_seconds',
      { method, route },
      reply.elapsedTime / 1000,
    );
    const bytes = Number(reply.getHeader('content-length') ?? 0);
    if (Number.isFinite(bytes) && bytes > 0) {
      ctx.metrics.increment('berrydisco_http_response_bytes_total', { route }, bytes);
    }
  });

/**
 * Transfer traffic carries its own bucket, one per session or per import job
 * (`SECURITY.md` §5.3), so it must not also drain the 600/min account budget:
 * a 1000-file import is thousands of chunk `PUT`s and import polls, and it used
 * to starve the reads the interface needs to repaint (SECURITY §5.3, ADR-0004
 * amendment). The import poll is exempt in both its forms — one job
 * (`GET /imports/{id}`) and the batch (`GET /imports?ids=`), which is the one
 * the desktop engine uses. Everything else still pays for the shared read window.
 */
function isScopedTransfer(url: string, method: string): boolean {
  const path = url.split('?')[0] ?? '';
  if (method === 'PUT') {
    return /^\/api\/v1\/uploads\/[0-9a-f-]{36}\/chunks\/\d+$/i.test(path);
  }
  if (method === 'GET') {
    return /^\/api\/v1\/imports(\/[0-9a-f-]{36})?$/i.test(path);
  }
  return false;
}

const KNOWN_METHODS = new Set(['GET', 'HEAD', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS']);

/**
 * Methods declared for this path (for 405/OPTIONS `Allow` headers). Matches the
 * registered route templates in `berryRoutes`, preferring the template with the
 * fewest parameters so a static segment (`/playlists/mutations`) wins over a
 * parameterised one (`/playlists/{playlistId}`) — `findRoute` alone would
 * advertise the parameterised resource's methods for the static path.
 */
function allowedMethods(app: FastifyInstance, url: string): string[] {
  const path = url.split('?')[0] ?? url;
  const routes = (app as unknown as { berryRoutes?: { method: string; url: string }[] }).berryRoutes ?? [];
  const matches = routes.filter((route) =>
    new RegExp(`^${route.url.replace(/[.*+?^${}()|[\]\\]/g, '\\$&').replace(/\{[^}]+\}/g, '[^/]+')}$`).test(path),
  );
  if (matches.length === 0) {
    return [...KNOWN_METHODS].filter((method) => app.findRoute({ method, url: path }) !== null);
  }
  const paramCount = (template: string): number => (template.match(/\{/g) ?? []).length;
  const best = Math.min(...matches.map((route) => paramCount(route.url)));
  const template = matches.find((route) => paramCount(route.url) === best)?.url;
  return [...new Set(matches.filter((route) => route.url === template).map((route) => route.method))];
}

function registerAuthGate(app: FastifyInstance, ctx: AppContext, auth: AuthService): void {
  // Methods outside Fastify's known set never reach routing (the router raises a
  // 400 parse error). Answer them 405 here, before auth, so an undeclared method
  // is a method error on every path (schemathesis ST204, A23 triage).
  app.addHook('onRequest', async (request, reply) => {
    if (KNOWN_METHODS.has(request.method)) return;
    await reply
      .code(405)
      .header('cache-control', 'no-store')
      .header('allow', allowedMethods(app, request.url).join(', '))
      .send(errorEnvelope(request, 'method_not_allowed', 'The method is not allowed for this resource.'));
  });
  app.addHook('preHandler', async (request, reply) => {
    const routeConfig = request.routeOptions.config as { public?: boolean } | undefined;
    if (request.method === 'OPTIONS') return;
    if (routeConfig?.public) return;

    const header = request.headers.authorization;
    if (!header || !header.startsWith('Bearer ')) {
      throw errors.unauthorized();
    }
    const claims = await auth.verifyAccessToken(header.slice('Bearer '.length));
    request.auth = claims;
    if (!isScopedTransfer(request.url, request.method)) {
      consume(ctx, `auth-read:${claims.userId}`, 600, 60);
    }
    void reply;
  });
}


  app.setNotFoundHandler((request, reply) => {
    if (request.method === 'OPTIONS') {
      // Automatic OPTIONS: declare the path's methods and answer 200 (RFC 9110 §15.4.1).
      return reply
        .code(200)
        .header('cache-control', 'no-store')
        .header('allow', allowedMethods(app, request.url).join(', '))
        .send('');
    }
    // A known method on a path that exists only for other methods is a 405, not a
    // 404 (RFC 9110 §15.5.6; schemathesis ST204). Unknown paths stay 404.
    const allowed = allowedMethods(app, request.url);
    if (allowed.length > 0 && !allowed.includes(request.method)) {
      return reply
        .code(405)
        .header('cache-control', 'no-store')
        .header('allow', allowed.join(', '))
        .send(errorEnvelope(request, 'method_not_allowed', 'The method is not allowed for this resource.'));
    }
    reply
      .code(404)
      .header('cache-control', 'no-store')
      .send(errorEnvelope(request, 'not_found', 'The requested resource does not exist.'));
  });

  app.setErrorHandler((error: FastifyError | ApiError | ZodError, request, reply) => {
    if (error instanceof ApiError) {
      if (error.headers) {
        for (const [name, value] of Object.entries(error.headers)) reply.header(name, value);
      }
      return reply
        .code(error.status)
        .send(errorEnvelope(request, error.code, error.message, error.details));
    }

    if (error instanceof ZodError) {
      return reply
        .code(422)
        .send(errorEnvelope(request, 'validation_failed', 'The request failed schema validation.', zodToDetails(error)));
    }

    const fastifyError = error as FastifyError;
    // Postgres rejects lone surrogates / NUL in text (22021) and malformed multipart
    // bodies fail in busboy with a plain Error. Both are client errors the schema
    // cannot express (schemathesis ST101/ST102), never 500s.
    if ((error as { code?: string }).code === '22021') {
      return reply.code(422).send(
        errorEnvelope(request, 'validation_failed', 'The request failed schema validation.', {
          fields: [{ path: '', message: 'text contains characters the database cannot store' }],
        }),
      );
    }
    if (error instanceof Error && error.message.startsWith('Multipart:')) {
      return reply.code(415).send(
        errorEnvelope(request, 'invalid_request', 'This endpoint requires a multipart/form-data body with a boundary.', {
          reason: 'multipart_required',
        }),
      );
    }
    if (fastifyError.code === 'FST_REQ_FILE_TOO_LARGE' || fastifyError.statusCode === 413) {
      return reply
        .code(413)
        .send(
          errorEnvelope(request, 'payload_too_large', 'The upload exceeds the configured limit.', {
            maxUploadBytes: config.maxUploadBytes,
          }),
        );
    }
    if (fastifyError.statusCode === 405) {
      // A method the route does not declare (schemathesis ST204): answer 405 with the
      // envelope rather than folding it into the generic 400 below.
      return reply
        .code(405)
        .send(errorEnvelope(request, 'method_not_allowed', 'The method is not allowed for this resource.'));
    }
    if (fastifyError.statusCode === 404) {
      return reply
        .code(404)
        .send(errorEnvelope(request, 'not_found', 'The requested resource does not exist.'));
    }
    if (fastifyError.code === 'FST_INVALID_MULTIPART_CONTENT_TYPE') {
      // A wrong or missing Content-Type is the client's mistake: 400
      // `invalid_request` (API §5), never `internal_error` and never a logged
      // server fault. The contract already declares 400 for `POST /imports`.
      return reply.code(400).send(
        errorEnvelope(request, 'invalid_request', 'This endpoint requires a multipart/form-data body.', {
          reason: 'multipart_required',
        }),
      );
    }
    // Any other 4xx a parser or plugin raises is still a client error. Answer
    // with the stable envelope instead of letting it fall through to 500.
    const status = fastifyError.statusCode;
    if (typeof status === 'number' && status >= 400 && status < 500) {
      return reply
        .code(400)
        .send(errorEnvelope(request, 'invalid_request', 'The request could not be parsed.'));
    }

    request.log.error({ err: error }, 'unhandled request error');
    return reply
      .code(500)
      .send(errorEnvelope(request, 'internal_error', 'An unexpected server error occurred.'));
  });

  if (config.METRICS_ENABLED) registerMetricsRoute(app, ctx);

  await app.register(
    async (api) => {
      registerAuthRoutes(api, ctx);
      registerServerRoutes(api, ctx);
      registerEnrichmentRoutes(api, ctx);
      registerLyricsRoutes(api, ctx);
      registerTrackRoutes(api, ctx);
      registerStreamRoutes(api, ctx);
      registerBrowseRoutes(api, ctx);
      registerUploadRoutes(api, ctx);
      registerPlaylistRoutes(api, ctx);
      registerCollectionRoutes(api, ctx);
      registerOrganiseRoutes(api, ctx);
      registerPlaybackRoutes(api, ctx);
      registerRecommendationRoutes(api, ctx);
      registerSearchRoutes(api, ctx);
      registerSoulseekRoutes(api, ctx);
    },
    { prefix: '/api/v1' },
  );

  // OBSERVABILITY §3: one `http.request` line per response. `route` is the route template
  // (`/api/v1/tracks/:id/stream`), never the URL, so a scan of unmatched paths stays one
  // value and the query string cannot leak into the log.
  app.addHook('onResponse', async (request, reply) => {
    const statusCode = reply.statusCode;
    const line = {
      event: 'http.request' satisfies LogEvent,
      method: request.method,
      route: request.routeOptions.url ?? 'unmatched',
      statusCode,
      durationMs: reply.elapsedTime,
    };
    if (statusCode >= 500) request.log.error(line, 'request completed');
    else if (statusCode >= 400) request.log.warn(line, 'request completed');
    else request.log.info(line, 'request completed');
  });

  return app;
}
