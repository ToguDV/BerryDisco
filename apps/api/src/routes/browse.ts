import type { FastifyInstance } from 'fastify';
import {
  albumQuerySchema,
  artistQuerySchema,
  genrePatchSchema,
  genreQuerySchema,
  relatedArtistQuerySchema,
} from '@berrydisco/contracts';
import type { AppContext } from '../context.js';
import { parseBody, parseQuery, parseUuidParam, requireAuth } from '../context.js';
import { errors } from '../lib/errors.js';
import { sendJson } from '../lib/etag.js';
import {
  getAlbum,
  getArtist,
  getRelatedArtists,
  listAlbums,
  listArtists,
  listGenres,
  renameGenre,
} from '../repositories/browse.js';

export function registerBrowseRoutes(app: FastifyInstance, ctx: AppContext): void {
  app.get('/albums', async (request, reply) => {
    requireAuth(request);
    const query = parseQuery(albumQuerySchema, request.query);
    return sendJson(request, reply, await listAlbums(ctx.sql, query));
  });

  app.get('/albums/:albumId', async (request, reply) => {
    requireAuth(request);
    const id = parseUuidParam((request.params as { albumId: string }).albumId, 'album');
    const album = await getAlbum(ctx.sql, id);
    if (!album) throw errors.notFound('The requested album does not exist.', { resource: 'album', id });
    return sendJson(request, reply, album);
  });

  app.get('/artists', async (request, reply) => {
    requireAuth(request);
    const query = parseQuery(artistQuerySchema, request.query);
    return sendJson(request, reply, await listArtists(ctx.sql, query));
  });

  app.get('/artists/:artistId', async (request, reply) => {
    requireAuth(request);
    const id = parseUuidParam((request.params as { artistId: string }).artistId, 'artist');
    const artist = await getArtist(ctx.sql, id);
    if (!artist) {
      throw errors.notFound('The requested artist does not exist.', { resource: 'artist', id });
    }
    return sendJson(request, reply, artist);
  });

  app.get('/artists/:artistId/related', async (request, reply) => {
    requireAuth(request);
    const id = parseUuidParam((request.params as { artistId: string }).artistId, 'artist');
    const query = parseQuery(relatedArtistQuerySchema, request.query);
    const related = await getRelatedArtists(ctx.sql, id, query.limit);
    if (!related) {
      throw errors.notFound('The requested artist does not exist.', { resource: 'artist', id });
    }
    return sendJson(request, reply, related);
  });

  app.get('/genres', async (request, reply) => {
    requireAuth(request);
    const query = parseQuery(genreQuerySchema, request.query);
    return sendJson(request, reply, await listGenres(ctx.sql, query));
  });

  app.patch('/genres/:genreId', async (request, reply) => {
    requireAuth(request);
    const id = parseUuidParam((request.params as { genreId: string }).genreId, 'genre');
    const body = parseBody(genrePatchSchema, request.body);
    return reply.code(200).send(await renameGenre(ctx.sql, id, body.name));
  });
}
