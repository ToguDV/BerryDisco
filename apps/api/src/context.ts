import type { FastifyRequest } from 'fastify';
import type { output, ZodTypeAny } from 'zod';
import type { QueueName } from '@berrydisco/db';
import type { JobEnvelope, Sql } from '@berrydisco/db';
import type { AppConfig } from './config.js';
import { derivedDir, inboxDir, libraryDir } from './config.js';
import { errors, zodToDetails } from './lib/errors.js';
import type { AuthService } from './lib/auth.js';
import type { RateLimiter } from './lib/rate-limit.js';
import { createApiMetrics, type MetricsRegistry } from './lib/metrics.js';
import type { Enricher } from '@berrydisco/enrichment';
import type { LyricsFetcher } from '@berrydisco/lyrics';
import type { SoulseekClient } from '@berrydisco/soulseek';

export interface EnqueueOptions {
  /**
   * pg-boss singleton key: while a job with this key is queued or active, another send with the
   * same key is ignored. The stream route uses it so ten cache-miss plays of an ALAC track
   * enqueue one `media.derivative` job, not ten (ADR-0021).
   */
  singletonKey?: string;
}

export type EnqueueFn = (
  queue: QueueName,
  data: JobEnvelope,
  options?: EnqueueOptions,
) => Promise<string | null>;

export interface AppContext {
  sql: Sql;
  config: AppConfig;
  auth: AuthService;
  limiter: RateLimiter;
  enqueue: EnqueueFn;
  libraryRoot: string;
  derivedRoot: string;
  inboxRoot: string;
  /** In-process Prometheus series; exposed only when METRICS_ENABLED is true. */
  metrics: MetricsRegistry;
  /** Real MusicBrainz client when ENABLE_ENRICHMENT is true, unless a test injected a fake. */
  enricher?: Enricher;
  /** Real lyrics provider chain when ENABLE_LYRICS is true, unless a test injected a fake. */
  lyricsFetcher?: LyricsFetcher;
  /** slskd client when SOULSEEK_ENABLED is true, unless a test injected a fake. */
  soulseek?: SoulseekClient;
}

export function createContext(
  sql: Sql,
  config: AppConfig,
  auth: AuthService,
  limiter: RateLimiter,
  enqueue: EnqueueFn,
  enricher?: Enricher,
  soulseek?: SoulseekClient,
  lyricsFetcher?: LyricsFetcher,
): AppContext {
  return {
    sql,
    config,
    auth,
    limiter,
    enqueue,
    libraryRoot: libraryDir(config),
    derivedRoot: derivedDir(config),
    inboxRoot: inboxDir(config),
    metrics: createApiMetrics(),
    ...(enricher ? { enricher } : {}),
    ...(lyricsFetcher ? { lyricsFetcher } : {}),
    ...(soulseek ? { soulseek } : {}),
  };
}

/** Query parameters are validated with 400s: the contract lists no 422 on GETs. */
export function parseQuery<S extends ZodTypeAny>(schema: S, value: unknown): output<S> {
  const parsed = schema.safeParse(value ?? {});
  if (!parsed.success) {
    throw errors.invalidRequest('One or more query parameters are invalid.', zodToDetails(parsed.error));
  }
  return parsed.data;
}

/** Request bodies are validated with 422 and a field list. */
export function parseBody<S extends ZodTypeAny>(schema: S, value: unknown): output<S> {
  const parsed = schema.safeParse(value ?? {});
  if (!parsed.success) {
    throw errors.validation('The request body failed schema validation.', zodToDetails(parsed.error));
  }
  return parsed.data;
}

/** Auth routes document 400 (not 422) for malformed bodies. */
export function parseAuthBody<S extends ZodTypeAny>(schema: S, value: unknown): output<S> {
  const parsed = schema.safeParse(value ?? {});
  if (!parsed.success) {
    throw errors.invalidRequest('The request body is malformed.', zodToDetails(parsed.error));
  }
  return parsed.data;
}

export function clientIp(request: FastifyRequest): string {
  return request.ip || request.socket.remoteAddress || 'unknown';
}

export function consume(
  ctx: AppContext,
  key: string,
  limit: number,
  windowSeconds: number,
): void {
  const retryAfter = ctx.limiter.consume(key, limit, windowSeconds);
  if (retryAfter > 0) throw errors.rateLimited(retryAfter);
}

export function requireAuth(request: FastifyRequest): void {
  if (!request.auth) throw errors.unauthorized();
}

export function parseUuidParam(value: unknown, resource: string): string {
  if (typeof value !== 'string' || !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(value)) {
    throw errors.notFound(`The requested ${resource} does not exist.`, { resource });
  }
  return value;
}
