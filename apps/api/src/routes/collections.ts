import type { FastifyInstance } from 'fastify';
import { collectionQuerySchema, collectionTrackQuerySchema } from '@berrydisco/contracts';
import type { AppContext } from '../context.js';
import { parseQuery, parseUuidParam, requireAuth } from '../context.js';
import { errors } from '../lib/errors.js';
import { sendJson } from '../lib/etag.js';
import {
  getCollection,
  listCollectionTracks,
  listCollections,
} from '../repositories/collections.js';

export function registerCollectionRoutes(app: FastifyInstance, ctx: AppContext): void {
  app.get('/collections', async (request, reply) => {
    requireAuth(request);
    const query = parseQuery(collectionQuerySchema, request.query);
    return sendJson(request, reply, await listCollections(ctx.sql, query));
  });

  app.get(
    '/collections/:collectionId/tracks',
    { },
    async (request, reply) => {
      requireAuth(request);
      const id = parseUuidParam(
        (request.params as { collectionId: string }).collectionId,
        'collection',
      );
      const collection = await getCollection(ctx.sql, id);
      if (!collection) {
        throw errors.notFound('The requested collection does not exist.', {
          resource: 'collection',
          id,
        });
      }
      const query = parseQuery(collectionTrackQuerySchema, request.query);
      const page = await listCollectionTracks(ctx.sql, collection, query);
      return sendJson(request, reply, { items: page.items, nextCursor: page.nextCursor });
    },
  );
}
