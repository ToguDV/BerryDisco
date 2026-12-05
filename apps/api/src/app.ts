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
import { createAuthService } from './lib/auth.js';
import { ApiError, errors, zodToDetails } from './lib/errors.js';
import { RateLimiter } from './lib/rate-limit.js';
import { registerAuthRoutes } from './routes/auth.js';
import { registerBrowseRoutes } from './routes/browse.js';
import { registerCollectionRoutes } from './routes/collections.js';
import { registerPlaybackRoutes } from './routes/playback.js';
import { registerPlaylistRoutes } from './routes/playlists.js';
import { registerServerRoutes } from './routes/server.js';
import { registerStreamRoutes } from './routes/stream.js';
import { registerTrackRoutes } from './routes/tracks.js';
import { registerUploadRoutes } from './routes/uploads.js';

export interface BuildAppOptions {
  sql: Sql;
  config: AppConfig;
  enqueue?: EnqueueFn;
  logger?: boolean;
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
            base: { service: 'berrydisco-api' },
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
      fileSize: config.maxUploadBytes,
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
      exposedHeaders: ['etag', 'x-request-id', 'idempotent-replay', 'retry-after', 'content-range'],
      maxAge: 600,
    });
  }

  app.addHook('onRequest', async (request, reply) => {
    reply.header('x-request-id', request.id);
    reply.header('x-content-type-options', 'nosniff');
    reply.header('x-frame-options', 'DENY');
    reply.header('referrer-policy', 'no-referrer');
    reply.header('permissions-policy', 'interest-cohort=()');
    reply.header('cross-origin-resource-policy', 'same-origin');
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
    consume(ctx, `auth-read:${claims.userId}`, 600, 60);
    void reply;
  });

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
    if (fastifyError.statusCode === 400) {
      return reply
        .code(400)
        .send(errorEnvelope(request, 'invalid_request', fastifyError.message));
    }

    request.log.error({ err: error }, 'unhandled request error');
    return reply
      .code(500)
      .send(errorEnvelope(request, 'internal_error', 'An unexpected server error occurred.'));
  });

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
      registerPlaybackRoutes(api, ctx);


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
