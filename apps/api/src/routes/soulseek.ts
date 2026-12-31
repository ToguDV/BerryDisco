/**
 * Soulseek acquisition through the operator-run slskd companion (ADR-0031). Every route is
 * off while `SOULSEEK_ENABLED=false` and answers 404 `not_found` with
 * `details.reason: soulseek_disabled` before spending a rate-limit bucket. The desktop never
 * talks to slskd; it names a search result and the server resolves the remote path again from
 * the stored search, validates it and feeds the existing import pipeline.
 */
import { rm } from 'node:fs/promises';
import { join } from 'node:path';
import type { FastifyInstance, FastifyRequest } from 'fastify';
import {
  SOULSEEK_MAX_ACTIVE_DOWNLOADS,
  soulseekDownloadListQuerySchema,
  soulseekDownloadRequestSchema,
  soulseekSearchRequestSchema,
  type SoulseekDownload,
  type SoulseekDownloadList,
  type SoulseekSearch,
} from '@berrydisco/contracts';
import { QUEUES, uuidv7 } from '@berrydisco/db';
import {
  normalizeSearchResults,
  toPublicSoulseekResult,
  SoulseekUnavailableError,
  type SoulseekClient,
  type SlskdSearchState,
} from '@berrydisco/soulseek';
import { soulseekStagingDir, type AppConfig } from '@berrydisco/config';
import type { AppContext } from '../context.js';
import { consume, parseBody, parseQuery, parseUuidParam, requireAuth } from '../context.js';
import { errors, ApiError } from '../lib/errors.js';
import { assertFreeSpace } from '../lib/uploads.js';
import {
  cancelSoulseekDownloadRow,
  confirmSoulseekDownloadRow,
  countActiveSoulseekDownloads,
  createSoulseekDownload,
  findActiveSoulseekDownloadByResult,
  getSoulseekDownload,
  listSoulseekDownloads,
  mapSoulseekDownload,
  resetSoulseekDownloadForRetry,
  revertSoulseekDownloadConfirm,
  type RawSoulseekDownloadRow,
} from '@berrydisco/soulseek';

const SOULSEEK_SEARCHES_PER_MINUTE = 30;
const SOULSEEK_DOWNLOADS_PER_MINUTE = 60;
const ACTIVE_DOWNLOAD_RETRY_AFTER_SECONDS = 30;

function requireSoulseek(ctx: AppContext): SoulseekClient {
  if (!ctx.config.soulseekEnabled || !ctx.soulseek) {
    throw errors.notFound('Soulseek acquisition is not enabled on this server.', {
      reason: 'soulseek_disabled',
    });
  }
  return ctx.soulseek;
}

function mapCompanionError(error: unknown, request: FastifyRequest): never {
  if (error instanceof SoulseekUnavailableError) {
    request.log.warn({ reason: error.reason }, 'soulseek companion unavailable');
    throw errors.unavailable('The Soulseek companion is not reachable.', {
      reason: 'soulseek_unavailable',
    });
  }
  throw error;
}

function normalizeOptions(config: AppConfig): {
  allowedExtensions: readonly string[];
  maxSizeBytes: number;
} {
  return { allowedExtensions: config.allowedCodecs, maxSizeBytes: config.maxUploadBytes };
}

function mapSearch(
  config: AppConfig,
  searchId: string,
  query: string,
  state: SlskdSearchState,
): SoulseekSearch {
  const normalized = normalizeSearchResults(state.responses, normalizeOptions(config));
  return {
    searchId,
    query: state.query || query,
    state: state.isComplete ? 'complete' : 'running',
    results: normalized.results.map(toPublicSoulseekResult),
    truncated: normalized.truncated,
  };
}

function mapDownload(row: RawSoulseekDownloadRow): SoulseekDownload {
  return mapSoulseekDownload(row);
}

async function assertActiveDownloadBudget(ctx: AppContext): Promise<void> {
  if ((await countActiveSoulseekDownloads(ctx.sql)) < SOULSEEK_MAX_ACTIVE_DOWNLOADS) return;
  throw new ApiError(
    429,
    'rate_limited',
    'Too many Soulseek downloads are active.',
    {
      reason: 'too_many_active_downloads',
      maxActiveDownloads: SOULSEEK_MAX_ACTIVE_DOWNLOADS,
    },
    { 'Retry-After': String(ACTIVE_DOWNLOAD_RETRY_AFTER_SECONDS) },
  );
}

async function removeStagedDownload(config: AppConfig, downloadId: string): Promise<void> {
  await rm(join(soulseekStagingDir(config), downloadId), {
    recursive: true,
    force: true,
  }).catch(() => undefined);
}

/**
 * The pg-boss job is a kick, not the durable trigger: the worker sweep also picks every
 * queue/importing row up, so a failed enqueue degrades to a two-second delay instead of a
 * stuck record.
 */
async function kickDownload(
  ctx: AppContext,
  request: FastifyRequest,
  downloadId: string,
): Promise<void> {
  try {
    await ctx.enqueue(QUEUES.soulseekDownload, { soulseekDownloadId: downloadId });
  } catch (error) {
    request.log.warn(
      { err: error, downloadId },
      'could not enqueue soulseek.download; the worker sweep will pick it up',
    );
  }
}

export function registerSoulseekRoutes(app: FastifyInstance, ctx: AppContext): void {
  app.post('/soulseek/searches', async (request, reply) => {
    requireAuth(request);
    const client = requireSoulseek(ctx);
    consume(ctx, `soulseek-search:${request.auth!.userId}`, SOULSEEK_SEARCHES_PER_MINUTE, 60);
    const body = parseBody(soulseekSearchRequestSchema, request.body);
    const searchId = uuidv7();
    let state: SlskdSearchState;
    try {
      state = await client.startSearch({ id: searchId, query: body.query });
    } catch (error) {
      mapCompanionError(error, request);
    }
    return reply
      .code(202)
      .header('retry-after', '1')
      .send(mapSearch(ctx.config, searchId, body.query, state));
  });

  app.get('/soulseek/searches/:searchId', async (request, reply) => {
    requireAuth(request);
    const client = requireSoulseek(ctx);
    const searchId = parseUuidParam(
      (request.params as { searchId: string }).searchId,
      'soulseek_search',
    );
    let state: SlskdSearchState | null;
    try {
      state = await client.getSearch(searchId);
    } catch (error) {
      mapCompanionError(error, request);
    }
    if (!state) {
      throw errors.notFound('The Soulseek search does not exist.', {
        resource: 'soulseek_search',
        id: searchId,
      });
    }
    return reply.code(200).send(mapSearch(ctx.config, searchId, '', state));
  });

  app.get('/soulseek/downloads', async (request, reply) => {
    requireAuth(request);
    requireSoulseek(ctx);
    const query = parseQuery(soulseekDownloadListQuerySchema, request.query);
    const rows = await listSoulseekDownloads(ctx.sql, query.limit);
    const body: SoulseekDownloadList = { items: rows.map(mapDownload) };
    return reply.code(200).send(body);
  });

  app.post('/soulseek/downloads', async (request, reply) => {
    requireAuth(request);
    const client = requireSoulseek(ctx);
    consume(ctx, `soulseek-download:${request.auth!.userId}`, SOULSEEK_DOWNLOADS_PER_MINUTE, 60);
    const body = parseBody(soulseekDownloadRequestSchema, request.body);
    await assertFreeSpace(ctx);

    let state: SlskdSearchState | null;
    try {
      state = await client.getSearch(body.searchId);
    } catch (error) {
      mapCompanionError(error, request);
    }
    if (!state) {
      throw errors.notFound('The Soulseek search does not exist.', {
        resource: 'soulseek_search',
        id: body.searchId,
      });
    }
    const normalized = normalizeSearchResults(state.responses, normalizeOptions(ctx.config));
    const result = normalized.results.find((candidate) => candidate.id === body.resultId);
    if (!result) {
      throw errors.notFound('That search result is no longer available.', {
        resource: 'soulseek_result',
        id: body.resultId,
        reason: 'search_result_unavailable',
      });
    }

    const active = await findActiveSoulseekDownloadByResult(ctx.sql, result.id);
    if (active) {
      return reply.code(202).header('retry-after', '1').send(mapDownload(active));
    }
    await assertActiveDownloadBudget(ctx);

    const row = await createSoulseekDownload(ctx.sql, {
      searchId: body.searchId,
      result,
    });
    await kickDownload(ctx, request, row.id);
    return reply.code(202).header('retry-after', '1').send(mapDownload(row));
  });

  app.get('/soulseek/downloads/:downloadId', async (request, reply) => {
    requireAuth(request);
    requireSoulseek(ctx);
    const downloadId = parseUuidParam(
      (request.params as { downloadId: string }).downloadId,
      'soulseek_download',
    );
    const row = await getSoulseekDownload(ctx.sql, downloadId);
    if (!row) {
      throw errors.notFound('The Soulseek download does not exist.', {
        resource: 'soulseek_download',
        id: downloadId,
      });
    }
    return reply.code(200).send(mapDownload(row));
  });

  app.post('/soulseek/downloads/:downloadId/confirm', async (request, reply) => {
    requireAuth(request);
    requireSoulseek(ctx);
    const downloadId = parseUuidParam(
      (request.params as { downloadId: string }).downloadId,
      'soulseek_download',
    );
    const row = await getSoulseekDownload(ctx.sql, downloadId);
    if (!row) {
      throw errors.notFound('The Soulseek download does not exist.', {
        resource: 'soulseek_download',
        id: downloadId,
      });
    }
    if (row.status !== 'awaiting_confirmation') {
      throw errors.conflict('This download is not awaiting confirmation.', {
        reason: 'download_not_awaiting_confirmation',
        status: row.status,
      });
    }
    const updated = await confirmSoulseekDownloadRow(ctx.sql, downloadId);
    if (!updated) {
      throw errors.conflict('This download is not awaiting confirmation.', {
        reason: 'download_not_awaiting_confirmation',
      });
    }
    try {
      await ctx.enqueue(QUEUES.soulseekDownload, { soulseekDownloadId: downloadId });
    } catch (error) {
      await revertSoulseekDownloadConfirm(ctx.sql, downloadId).catch(() => undefined);
      request.log.error({ err: error, downloadId }, 'could not enqueue soulseek.download');
      throw errors.internal('The import could not be queued.');
    }
    return reply.code(202).header('retry-after', '1').send(mapDownload(updated));
  });

  app.post('/soulseek/downloads/:downloadId/cancel', async (request, reply) => {
    requireAuth(request);
    const client = requireSoulseek(ctx);
    const downloadId = parseUuidParam(
      (request.params as { downloadId: string }).downloadId,
      'soulseek_download',
    );
    const row = await getSoulseekDownload(ctx.sql, downloadId);
    if (!row) {
      throw errors.notFound('The Soulseek download does not exist.', {
        resource: 'soulseek_download',
        id: downloadId,
      });
    }
    if (row.status === 'cancelled') return reply.code(200).send(mapDownload(row));
    if (row.status === 'importing' || row.status === 'succeeded' || row.status === 'failed') {
      throw errors.conflict('This download can no longer be cancelled.', {
        reason: 'download_not_cancellable',
        status: row.status,
      });
    }

    if (row.batch_id && row.status !== 'awaiting_confirmation') {
      try {
        const transfers = await client.listDownloads();
        const transfer = transfers.find((candidate) => candidate.batchId === row.batch_id);
        if (transfer) {
          await client.cancelDownload({ username: transfer.username, transferId: transfer.id });
        }
      } catch (error) {
        if (error instanceof SoulseekUnavailableError) {
          request.log.warn(
            { reason: error.reason, downloadId },
            'could not cancel the slskd transfer; marking the download cancelled locally',
          );
        } else {
          throw error;
        }
      }
    }
    await removeStagedDownload(ctx.config, downloadId);
    const updated = await cancelSoulseekDownloadRow(ctx.sql, downloadId);
    if (!updated) {
      const current = await getSoulseekDownload(ctx.sql, downloadId);
      if (current?.status === 'cancelled') return reply.code(200).send(mapDownload(current));
      throw errors.conflict('This download can no longer be cancelled.', {
        reason: 'download_not_cancellable',
        status: current?.status ?? 'missing',
      });
    }
    return reply.code(200).send(mapDownload(updated));
  });

  app.post('/soulseek/downloads/:downloadId/retry', async (request, reply) => {
    requireAuth(request);
    requireSoulseek(ctx);
    const downloadId = parseUuidParam(
      (request.params as { downloadId: string }).downloadId,
      'soulseek_download',
    );
    const row = await getSoulseekDownload(ctx.sql, downloadId);
    if (!row) {
      throw errors.notFound('The Soulseek download does not exist.', {
        resource: 'soulseek_download',
        id: downloadId,
      });
    }
    if (row.status !== 'failed' && row.status !== 'cancelled') {
      throw errors.conflict('Only failed or cancelled downloads can be retried.', {
        reason: 'download_not_retryable',
        status: row.status,
      });
    }
    await assertFreeSpace(ctx);
    await assertActiveDownloadBudget(ctx);
    await removeStagedDownload(ctx.config, downloadId);
    const updated = await resetSoulseekDownloadForRetry(ctx.sql, downloadId);
    if (!updated) {
      throw errors.conflict('Only failed or cancelled downloads can be retried.', {
        reason: 'download_not_retryable',
      });
    }
    await kickDownload(ctx, request, downloadId);
    return reply.code(202).header('retry-after', '1').send(mapDownload(updated));
  });
}
