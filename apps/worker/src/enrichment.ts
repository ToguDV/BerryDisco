/**
 * Automatic background metadata enrichment (ADR-0027). The worker looks up each artist, album
 * and track that has no cached `metadata_enrichments` row, using only the entity's stored names
 * through the shared guarded MusicBrainz client (SECURITY §6.6), and caches the result in the
 * same `metadata_enrichments` table the API refresh routes write.
 *
 * The sweep (`enqueueMissingEnrichments`) mirrors the `features.analyze` backfill: keyset pages
 * by id in deterministic order, bounded by a per-run cap, and sends low-priority
 * (`priority: -1`) `enrichment.fetch` jobs. A job is idempotent: an existing cache row is
 * skipped, a missing entity finishes without a write, and failed lookups persist an attempt row
 * (`metadata_enrichment_attempts`) so repeated sweeps do not hammer MusicBrainz: `not_found` is
 * suppressed for 30 days, `unavailable` for 15 minutes.
 */
import type {
  AlbumEnrichment,
  ArtistEnrichment,
  MetadataEnrichment,
} from '@berrydisco/contracts';
import {
  clearEnrichmentAttempt,
  createFallbackEnricher,
  EnrichmentNotFoundError,
  EnrichmentUnavailableError,
  getAlbumEnrichmentSource,
  getArtistEnrichmentSource,
  getEnrichment,
  getTrackEnrichmentSource,
  recordEnrichmentAttempt,
  storeEnrichmentIfEntityExists,
  writeAlbumCoverFile,
  writeArtistImageFile,
  type ArtistImageDownload,
  type Enricher,
  type EnrichmentEntityType,
} from '@berrydisco/enrichment';
import { QUEUES, type QueueName } from '@berrydisco/db';
import type { WorkerContext } from './import.js';

export interface EnrichmentJobData {
  entityType: EnrichmentEntityType;
  entityId: string;
}

export type EnrichmentJobOutcome =
  | 'stored'
  | 'skipped-cached'
  | 'not_found'
  | 'missing-entity';

export interface EnrichmentDeps {
  /** Test seam; production builds one guarded MusicBrainz client per worker process. */
  enricher?: Enricher;
  now?: () => Date;
}

/** Sweep page size and per-run cap, matching the analysis backfill (ADR-0027). */
export const ENRICHMENT_SWEEP_LIMIT = 500;
export const ENRICHMENT_SWEEP_MAX_ENQUEUED = 10_000;

let processEnricher: { contact: string; enricher: Enricher } | null = null;

function defaultEnricher(contact: string, logger: WorkerContext['logger']): Enricher {
  if (!processEnricher || processEnricher.contact !== contact) {
    processEnricher = {
      contact,
      enricher: createFallbackEnricher({
        contact,
        onWarning: (warning) => logger.warn({ ...warning }, 'enrichment provider unavailable'),
      }),
    };
  }
  return processEnricher.enricher;
}

async function cachedEnrichment(
  ctx: WorkerContext,
  entityType: EnrichmentEntityType,
  entityId: string,
): Promise<MetadataEnrichment | null> {
  switch (entityType) {
    case 'artist':
      return getEnrichment(ctx.sql, 'artist', entityId);
    case 'album':
      return getEnrichment(ctx.sql, 'album', entityId);
    case 'track':
      return getEnrichment(ctx.sql, 'track', entityId);
  }
}

/**
 * Handles one `enrichment.fetch` job. Success upserts the cache row with the entity-row lock
 * (`FOR KEY SHARE`, no orphan write) and clears any earlier attempt. No match records a
 * `not_found` attempt and completes (no pg-boss retry). An unavailable upstream records an
 * `unavailable` attempt and throws so pg-boss retries with its own backoff.
 */
export async function processEnrichmentJob(
  ctx: WorkerContext,
  data: EnrichmentJobData,
  deps: EnrichmentDeps = {},
): Promise<EnrichmentJobOutcome> {
  const now = deps.now ?? (() => new Date());
  if (await cachedEnrichment(ctx, data.entityType, data.entityId)) {
    await clearEnrichmentAttempt(ctx.sql, data.entityType, data.entityId);
    return 'skipped-cached';
  }

  const enricher = deps.enricher ?? defaultEnricher(ctx.config.enrichmentContact, ctx.logger);

  if (data.entityType === 'artist') {
    const source = await getArtistEnrichmentSource(ctx.sql, data.entityId);
    if (!source) {
      await clearEnrichmentAttempt(ctx.sql, data.entityType, data.entityId);
      return 'missing-entity';
    }
    return lookupAndStore(
      ctx,
      data,
      async () => {
        if (enricher.lookupArtistDetailed) return enricher.lookupArtistDetailed(source);
        return { enrichment: await enricher.lookupArtist(source), image: null };
      },
      now,
    );
  }
  if (data.entityType === 'album') {
    const source = await getAlbumEnrichmentSource(ctx.sql, data.entityId);
    if (!source) {
      await clearEnrichmentAttempt(ctx.sql, data.entityType, data.entityId);
      return 'missing-entity';
    }
    return lookupAndStore(
      ctx,
      data,
      async () => {
        if (enricher.lookupAlbumDetailed) return enricher.lookupAlbumDetailed(source);
        return { enrichment: await enricher.lookupAlbum(source), cover: null };
      },
      now,
    );
  }
  const source = await getTrackEnrichmentSource(ctx.sql, data.entityId);
  if (!source) {
    await clearEnrichmentAttempt(ctx.sql, data.entityType, data.entityId);
    return 'missing-entity';
  }
  return lookupAndStore(
    ctx,
    data,
    async () => ({ enrichment: await enricher.lookupTrack(source), image: null }),
    now,
  );
}

interface LookupResult {
  enrichment: MetadataEnrichment;
  image?: ArtistImageDownload | null;
  cover?: ArtistImageDownload | null;
}

async function lookupAndStore(
  ctx: WorkerContext,
  data: EnrichmentJobData,
  lookup: () => Promise<LookupResult>,
  now: () => Date,
): Promise<EnrichmentJobOutcome> {
  try {
    const result = await lookup();
    let enrichment = result.enrichment;
    if (result.image) {
      try {
        await writeArtistImageFile(ctx.derivedRoot, result.image);
      } catch {
        ctx.logger.warn(
          { entityType: data.entityType, entityId: data.entityId },
          'artist image write failed',
        );
        if (data.entityType === 'artist') {
          enrichment = { ...(enrichment as ArtistEnrichment), image: null };
        }
      }
    }
    if (result.cover) {
      try {
        await writeAlbumCoverFile(ctx.derivedRoot, result.cover);
      } catch {
        ctx.logger.warn(
          { entityType: data.entityType, entityId: data.entityId },
          'album cover write failed',
        );
        if (data.entityType === 'album') {
          enrichment = { ...(enrichment as AlbumEnrichment), cover: null };
        }
      }
    }
    const stored = await storeEnrichmentIfEntityExists(
      ctx.sql,
      data.entityType,
      data.entityId,
      enrichment,
    );
    await clearEnrichmentAttempt(ctx.sql, data.entityType, data.entityId);
    if (!stored) {
      ctx.logger.info(
        { entityType: data.entityType, entityId: data.entityId },
        'enrichment.fetch entity disappeared before store',
      );
      return 'missing-entity';
    }
    ctx.logger.info(
      { entityType: data.entityType, entityId: data.entityId, fetchedAt: enrichment.fetchedAt },
      'enrichment.fetch stored',
    );
    return 'stored';
  } catch (error) {
    if (error instanceof EnrichmentNotFoundError) {
      await recordEnrichmentAttempt(ctx.sql, data.entityType, data.entityId, 'not_found', now());
      ctx.logger.info(
        { entityType: data.entityType, entityId: data.entityId },
        'enrichment.fetch not_found',
      );
      return 'not_found';
    }
    if (error instanceof EnrichmentUnavailableError) {
      await recordEnrichmentAttempt(ctx.sql, data.entityType, data.entityId, 'unavailable', now());
      ctx.logger.warn(
        { entityType: data.entityType, entityId: data.entityId, reason: error.reason },
        'enrichment.fetch unavailable',
      );
    }
    throw error;
  }
}

export interface EnrichmentJobSender {
  send(
    name: QueueName,
    data: EnrichmentJobData,
    options?: { priority?: number; singletonKey?: string; singletonSeconds?: number },
  ): Promise<unknown>;
}

interface MissingRow {
  id: string;
}

/**
 * Enqueues `enrichment.fetch` for every artist, album and track with no cached enrichment and
 * no fresh failed attempt (30 days for `not_found`, 15 minutes for `unavailable`). Deterministic:
 * entity type order `artist`, `album`, `track`, and id order inside each type. Bounded by
 * `maxEnqueued` per run and idempotent; the hour-long throttle keyed by entity prevents
 * repeated sweeps (import/scan/GC/boot) from piling up duplicate jobs for the same entity.
 */
export async function enqueueMissingEnrichments(
  sender: EnrichmentJobSender,
  ctx: WorkerContext,
  limit: number = ENRICHMENT_SWEEP_LIMIT,
  maxEnqueued: number = ENRICHMENT_SWEEP_MAX_ENQUEUED,
): Promise<{ enqueued: number }> {
  if (!ctx.config.enableEnrichment) return { enqueued: 0 };
  let enqueued = 0;
  for (const entityType of ['artist', 'album', 'track'] as const) {
    let cursorId: string | null = null;
    while (enqueued < maxEnqueued) {
      const pageLimit = Math.min(limit, maxEnqueued - enqueued);
      if (pageLimit <= 0) break;
      const rows = await missingPage(ctx, entityType, cursorId, pageLimit);
      if (rows.length === 0) break;
      for (const row of rows) {
        await sender.send(
          QUEUES.enrichmentFetch,
          { entityType, entityId: row.id },
          {
            priority: -1,
            singletonKey: `${entityType}:${row.id}`,
            singletonSeconds: 60 * 60,
          },
        );
        enqueued += 1;
      }
      const last: MissingRow = rows[rows.length - 1]!;
      cursorId = last.id;
      if (rows.length < pageLimit) break;
    }
  }
  if (enqueued > 0) ctx.logger.info({ enqueued }, 'enrichment backfill sweep');
  return { enqueued };
}

async function missingPage(
  ctx: WorkerContext,
  entityType: EnrichmentEntityType,
  cursorId: string | null,
  limit: number,
): Promise<MissingRow[]> {
  switch (entityType) {
    case 'artist':
      return ctx.sql<MissingRow[]>`
        SELECT a.id
        FROM artists a
        LEFT JOIN metadata_enrichments me
          ON me.entity_type = 'artist' AND me.entity_id = a.id
        LEFT JOIN metadata_enrichment_attempts at
          ON at.entity_type = 'artist' AND at.entity_id = a.id
        WHERE me.entity_id IS NULL
          AND (at.entity_id IS NULL OR NOT (
            (at.outcome = 'not_found' AND at.attempted_at > now() - interval '30 days')
            OR (at.outcome = 'unavailable' AND at.attempted_at > now() - interval '15 minutes')
          ))
          AND (${cursorId}::uuid IS NULL OR a.id > ${cursorId}::uuid)
        ORDER BY a.id
        LIMIT ${limit}
      `;
    case 'album':
      return ctx.sql<MissingRow[]>`
        SELECT al.id
        FROM albums al
        LEFT JOIN metadata_enrichments me
          ON me.entity_type = 'album' AND me.entity_id = al.id
        LEFT JOIN metadata_enrichment_attempts at
          ON at.entity_type = 'album' AND at.entity_id = al.id
        WHERE me.entity_id IS NULL
          AND (at.entity_id IS NULL OR NOT (
            (at.outcome = 'not_found' AND at.attempted_at > now() - interval '30 days')
            OR (at.outcome = 'unavailable' AND at.attempted_at > now() - interval '15 minutes')
          ))
          AND (${cursorId}::uuid IS NULL OR al.id > ${cursorId}::uuid)
        ORDER BY al.id
        LIMIT ${limit}
      `;
    case 'track':
      return ctx.sql<MissingRow[]>`
        SELECT t.id
        FROM tracks t
        LEFT JOIN metadata_enrichments me
          ON me.entity_type = 'track' AND me.entity_id = t.id
        LEFT JOIN metadata_enrichment_attempts at
          ON at.entity_type = 'track' AND at.entity_id = t.id
        WHERE me.entity_id IS NULL
          AND (at.entity_id IS NULL OR NOT (
            (at.outcome = 'not_found' AND at.attempted_at > now() - interval '30 days')
            OR (at.outcome = 'unavailable' AND at.attempted_at > now() - interval '15 minutes')
          ))
          AND (${cursorId}::uuid IS NULL OR t.id > ${cursorId}::uuid)
        ORDER BY t.id
        LIMIT ${limit}
      `;
  }
}
