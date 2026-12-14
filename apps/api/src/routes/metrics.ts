import { createHash, timingSafeEqual } from 'node:crypto';
import { access, readdir, stat } from 'node:fs/promises';
import { constants } from 'node:fs';
import { join } from 'node:path';
import type { FastifyInstance, FastifyRequest } from 'fastify';
import type { AppContext } from '../context.js';
import { clientIp, consume } from '../context.js';
import { errors } from '../lib/errors.js';
import {
  importStatusCounts,
  libraryTrackCount,
  poolConnectionCounts,
} from '../repositories/metrics.js';
import { pingDatabase } from '../repositories/health.js';

/**
 * `GET /metrics`, Prometheus text format, on the same port as the API. Off by
 * default: the route is not registered at all when `METRICS_ENABLED` is false
 * (a test asserts both the 404 and the absent route), and enabling it without
 * `METRICS_TOKEN` is a boot error rather than an open endpoint
 * (`docs/SECURITY.md` §10, ADR-0011).
 *
 * Not part of `docs/api/openapi.yaml`: that document is the JSON contract the
 * clients are generated from, and this endpoint is an operational surface with
 * a different media type. Its contract is the metric table in
 * `docs/ops/OBSERVABILITY.md` §6.
 */

const BYTES_CACHE_MS = 60_000;

function digest(value: string): Buffer {
  return createHash('sha256').update(value, 'utf8').digest();
}

function authorizedToken(ctx: AppContext, request: FastifyRequest): boolean {
  const expected = ctx.config.METRICS_TOKEN;
  const header = request.headers.authorization;
  if (!expected || !header || !header.startsWith('Bearer ')) return false;
  // Compare digests so the comparison is length-independent and constant-time.
  return timingSafeEqual(digest(header.slice('Bearer '.length)), digest(expected));
}

async function directoryBytes(root: string, depth = 0): Promise<number> {
  // inbox/{uploadId}/*.part is two levels; the cap keeps a pathological tree
  // from turning a scrape into an unbounded walk.
  if (depth > 3) return 0;
  let total = 0;
  for (const entry of await readdir(root, { withFileTypes: true })) {
    const path = join(root, entry.name);
    if (entry.isDirectory()) total += await directoryBytes(path, depth + 1);
    else if (entry.isFile()) total += (await stat(path)).size;
  }
  return total;
}

function poolState(state: string): 'active' | 'idle' | 'waiting' {
  if (state === 'active') return 'active';
  if (state === 'idle') return 'idle';
  // `idle in transaction`, `idle in transaction (aborted)` and anything the
  // server adds later is a connection nobody should be holding.
  return 'waiting';
}

/**
 * Sums raw `pg_stat_activity` states into the three published buckets.
 * `setGauge` assigns, so collapsing per-row in the handler would let a later
 * `idle in transaction (aborted)` row overwrite an earlier `idle in
 * transaction` count instead of adding to it.
 */
export function aggregatePoolStates(
  rows: { state: string; count: number }[],
): Map<'active' | 'idle' | 'waiting', number> {
  const totals = new Map<'active' | 'idle' | 'waiting', number>();
  for (const row of rows) {
    const state = poolState(row.state);
    totals.set(state, (totals.get(state) ?? 0) + Number(row.count));
  }
  return totals;
}

export function registerMetricsRoute(app: FastifyInstance, ctx: AppContext): void {
  let inboxCache: { at: number; bytes: number } | null = null;

  app.get('/metrics', { config: { public: true } }, async (request, reply) => {
    // Auth first: an unauthenticated caller must not be able to drain the scraper's rate-limit
    // bucket for the IP. A failed comparison still spends from its own failure bucket, so
    // guessing the token is not free; a correct token never touches that bucket, which is what
    // keeps a noisy neighbour on the same IP from locking the real scraper out.
    if (!authorizedToken(ctx, request)) {
      consume(ctx, `metrics-fail:${clientIp(request)}`, 30, 60);
      throw errors.unauthorized();
    }
    consume(ctx, `metrics:${clientIp(request)}`, 120, 60);

    const metrics = ctx.metrics;
    const [imports, tracks, pool] = await Promise.all([
      importStatusCounts(ctx.sql),
      libraryTrackCount(ctx.sql),
      poolConnectionCounts(ctx.sql),
    ]);

    metrics.clearSeries('berrydisco_imports_total');
    for (const row of imports) {
      metrics.increment(
        'berrydisco_imports_total',
        { status: row.status, error_code: row.error_code ?? '' },
        Number(row.count),
      );
    }
    const importCount = (status: string): number =>
      imports.filter((row) => row.status === status).reduce((sum, row) => sum + Number(row.count), 0);
    metrics.setGauge('berrydisco_queue_depth', { queue: 'import.upload' }, importCount('queued'));
    metrics.setGauge('berrydisco_jobs_in_flight', { queue: 'import.upload' }, importCount('running'));

    metrics.setGauge('berrydisco_library_tracks', {}, tracks);

    const now = Date.now();
    if (!inboxCache || now - inboxCache.at >= BYTES_CACHE_MS) {
      const bytes = await directoryBytes(ctx.inboxRoot).catch(() => 0);
      inboxCache = { at: now, bytes };
    }
    metrics.setGauge('berrydisco_inbox_bytes', {}, inboxCache.bytes);

    metrics.clearSeries('berrydisco_db_pool_connections');
    for (const [state, count] of aggregatePoolStates(pool)) {
      metrics.setGauge('berrydisco_db_pool_connections', { state }, count);
    }

    let ready = 1;
    try {
      await pingDatabase(ctx.sql);
      await access(ctx.config.dataDir, constants.W_OK);
    } catch {
      ready = 0;
    }
    metrics.setGauge('berrydisco_ready', {}, ready);

    reply.header('cache-control', 'no-store');
    return reply
      .code(200)
      .type('text/plain; version=0.0.4; charset=utf-8')
      .send(metrics.render());
  });
}
