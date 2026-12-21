import type { FastifyInstance, FastifyRequest } from 'fastify';
import type { MetadataEnrichment } from '@berrydisco/contracts';
import type { AppContext } from '../context.js';
import { consume, parseUuidParam, requireAuth } from '../context.js';
import { errors } from '../lib/errors.js';
import {
  EnrichmentNotFoundError,
  EnrichmentUnavailableError,
  type Enricher,
} from '../lib/enrichment.js';
import {
  getAlbumEnrichmentSource,
  getArtistEnrichmentSource,
  getTrackEnrichmentSource,
  storeEnrichmentIfEntityExists,
  type EnrichmentEntityType,
} from '../repositories/enrichment.js';

function enrichmentDisabled() {
  return errors.notFound('Metadata enrichment is disabled on this server.', {
    reason: 'enrichment_disabled',
  });
}

async function runLookup<T>(
  request: FastifyRequest,
  ctx: AppContext,
  entityType: EnrichmentEntityType,
  entityId: string,
  lookup: (enricher: Enricher) => Promise<T>,
): Promise<T> {
  if (!ctx.enricher) {
    throw errors.unavailable('Metadata enrichment is not configured.');
  }
  try {
    return await lookup(ctx.enricher);
  } catch (error) {
    if (error instanceof EnrichmentNotFoundError) {
      request.log.info({ entityType, entityId }, 'enrichment lookup found no MusicBrainz match');
      throw errors.notFound('No MusicBrainz match was found.');
    }
    const reason =
      error instanceof EnrichmentUnavailableError ? error.reason : 'unexpected_error';
    // Never log the outbound URL, query string or upstream body; only stable identifiers.
    request.log.warn({ entityType, entityId, reason }, 'enrichment lookup unavailable');
    throw errors.unavailable('MusicBrainz did not answer.');
  }
}

async function storeEnrichment(
  ctx: AppContext,
  entityType: EnrichmentEntityType,
  entityId: string,
  enrichment: MetadataEnrichment,
): Promise<void> {
  const stored = await storeEnrichmentIfEntityExists(
    ctx.sql,
    entityType,
    entityId,
    enrichment,
  );
  if (!stored) {
    throw errors.notFound(`The requested ${entityType} does not exist.`, {
      resource: entityType,
      id: entityId,
    });
  }
}

export function registerEnrichmentRoutes(app: FastifyInstance, ctx: AppContext): void {
  app.post('/artists/:artistId/enrich', async (request, reply) => {
    requireAuth(request);
    if (!ctx.config.enableEnrichment) throw enrichmentDisabled();
    const id = parseUuidParam((request.params as { artistId: string }).artistId, 'artist');
    consume(ctx, `enrich:${request.auth!.userId}`, 10, 60);

    const source = await getArtistEnrichmentSource(ctx.sql, id);
    if (!source) {
      throw errors.notFound('The requested artist does not exist.', { resource: 'artist', id });
    }
    const enrichment = await runLookup(request, ctx, 'artist', id, (enricher) =>
      enricher.lookupArtist({ name: source.name }),
    );
    await storeEnrichment(ctx, 'artist', id, enrichment);
    return reply.code(200).send(enrichment);
  });

  app.post('/albums/:albumId/enrich', async (request, reply) => {
    requireAuth(request);
    if (!ctx.config.enableEnrichment) throw enrichmentDisabled();
    const id = parseUuidParam((request.params as { albumId: string }).albumId, 'album');
    consume(ctx, `enrich:${request.auth!.userId}`, 10, 60);

    const source = await getAlbumEnrichmentSource(ctx.sql, id);
    if (!source) {
      throw errors.notFound('The requested album does not exist.', { resource: 'album', id });
    }
    const enrichment = await runLookup(request, ctx, 'album', id, (enricher) =>
      enricher.lookupAlbum({ title: source.title, artist: source.artist }),
    );
    await storeEnrichment(ctx, 'album', id, enrichment);
    return reply.code(200).send(enrichment);
  });

  app.post('/tracks/:trackId/enrich', async (request, reply) => {
    requireAuth(request);
    if (!ctx.config.enableEnrichment) throw enrichmentDisabled();
    const id = parseUuidParam((request.params as { trackId: string }).trackId, 'track');
    consume(ctx, `enrich:${request.auth!.userId}`, 10, 60);

    const source = await getTrackEnrichmentSource(ctx.sql, id);
    if (!source) {
      throw errors.notFound('The requested track does not exist.', { resource: 'track', id });
    }
    const enrichment = await runLookup(request, ctx, 'track', id, (enricher) =>
      enricher.lookupTrack({ title: source.title, artist: source.artist }),
    );
    await storeEnrichment(ctx, 'track', id, enrichment);
    return reply.code(200).send(enrichment);
  });
}
