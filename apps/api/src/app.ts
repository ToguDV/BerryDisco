import { mkdir } from 'node:fs/promises';
import Fastify, { type FastifyError, type FastifyInstance } from 'fastify';
import cors from '@fastify/cors';
import multipart from '@fastify/multipart';
import { ZodError } from 'zod';
import { uuidv7 } from '@berrydisco/db';
import type { AppContext, EnqueueFn } from './context.js';
import { consume, createContext } from './context.js';
import type { AppConfig } from './config.js';
import type { Sql } from '@berrydisco/db';
import { createAuthService, type AuthService } from './lib/auth.js';
import { ApiError, errors, zodToDetails } from './lib/errors.js';
import { redactError, redactRequest } from './lib/redact.js';
import { RateLimiter } from './lib/rate-limit.js';
import { registerAuthRoutes } from './routes/auth.js';
import { registerBrowseRoutes } from './routes/browse.js';
import { registerCollectionRoutes } from './routes/collections.js';
import { registerPlaybackRoutes } from './routes/playback.js';
import { registerMetricsRoute } from './routes/metrics.js';
import { registerOrganiseRoutes } from './routes/organise.js';
import { registerPlaylistRoutes } from './routes/playlists.js';
import { registerSearchRoutes } from './routes/search.js';
import { registerRecommendationRoutes } from './routes/recommendations.js';
import { registerServerRoutes } from './routes/server.js';
import { registerStreamRoutes } from './routes/stream.js';
import { registerTrackRoutes } from './routes/tracks.js';
import { registerUploadRoutes } from './routes/uploads.js';

export interface BuildAppOptions {
  sql: Sql;
  config: AppConfig;
  enqueue?: EnqueueFn;
  logger?: boolean;
  /**
   * Destination for pino output. The security suite injects a capturing stream so
   * SEC-25/SEC-26 can assert on the real log lines (TESTING §3.2 `captureLogs()`).
   */
  loggerStream?: { write: (chunk: string) => void };
}

const REQUEST_ID_RE = /^[A-Za-z0-9._:-]{8,128}$/;

function genRequestId(headers: Record<string, string | string[] | undefined>): string {
  const inbound = headers['x-request-id'];
  const value = Array.isArray(inbound) ? inbound[0] : inbound;
  if (value && REQUEST_ID_RE.test(value)) return value;
  return uuidv7();
}

function errorEnvelope(
  request: { id: string },
  code: string,
  message: string,
  details?: unknown,
): { error: { code: string; message: string; details?: unknown; requestId: string } } {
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
  const ctx: AppContext = createContext(sql, config, auth, limiter, enqueue);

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
    exposeHeadRoutes: false,
  });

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
      allowedHeaders: ['authorization', 'content-type', 'idempotency-key', 'content-range', 'if-none-match'],
      exposedHeaders: [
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

function registerAuthGate(app: FastifyInstance, ctx: AppContext, auth: AuthService): void {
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
    if (fastifyError.code === 'FST_REQ_FILE_TOO_LARGE' || fastifyError.statusCode === 413) {
      return reply
        .code(413)
        .send(
          errorEnvelope(request, 'payload_too_large', 'The upload exceeds the configured limit.', {
            maxUploadBytes: config.maxUploadBytes,
          }),
        );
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
      registerTrackRoutes(api, ctx);
      registerStreamRoutes(api, ctx);
      registerBrowseRoutes(api, ctx);
      registerUploadRoutes(api, ctx);
      registerPlaylistRoutes(api, ctx);
      registerCollectionRoutes(api, ctx);
      registerOrganiseRoutes(api, ctx);
      registerPlaybackRoutes(api, ctx);
      registerSearchRoutes(api, ctx);
      registerRecommendationRoutes(api, ctx);


      api.get('/search', async (request, reply) => {
        return reply
          .code(404)
          .send(
            errorEnvelope(request, 'not_found', 'Search is reserved for M3 and not implemented by this server.', {
              reason: 'search_not_implemented',
            }),
          );
      });
    },
    { prefix: '/api/v1' },
  );

  return app;
}
