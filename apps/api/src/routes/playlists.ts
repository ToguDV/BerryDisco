import type { FastifyInstance } from 'fastify';
import {
  playlistCreateSchema,
  playlistItemQuerySchema,
  playlistItemsAddSchema,
  playlistItemsReplaceSchema,
  playlistMutationReplaySchema,
  playlistPatchSchema,
  playlistQuerySchema,
} from '@berrydisco/contracts';
import type { AppContext } from '../context.js';
import { parseBody, parseQuery, parseUuidParam, requireAuth } from '../context.js';
import { errors } from '../lib/errors.js';
import { sendJson } from '../lib/etag.js';
import { withIdempotency, withIdempotencyTransactional } from '../lib/idempotency.js';
import { inTransaction } from '../lib/tx.js';
import {
  addPlaylistItemsTx,
  createPlaylist,
  deletePlaylist,
  getPlaylist,
  listPlaylistItems,
  listPlaylists,
  patchPlaylist,
  removePlaylistItem,
  replayPlaylistMutationsTx,
  replacePlaylistItems,
} from '../repositories/playlists.js';

export function registerPlaylistRoutes(app: FastifyInstance, ctx: AppContext): void {
  app.get('/playlists', async (request, reply) => {
    requireAuth(request);
    const query = parseQuery(playlistQuerySchema, request.query);
    return sendJson(request, reply, await listPlaylists(ctx.sql, query));
  });

  app.post('/playlists', async (request, reply) => {
    requireAuth(request);
    const body = parseBody(playlistCreateSchema, request.body);
    return withIdempotency(ctx.sql, request, reply, async (conn) => {
      const playlist = await createPlaylist(conn, {
        name: body.name,
        description: body.description,
        isSmart: body.isSmart === true,
        rules: body.rules,
      });
      return { status: 201, body: playlist };
    });
  });

  app.post('/playlists/mutations', async (request, reply) => {
    requireAuth(request);
    const body = parseBody(playlistMutationReplaySchema, request.body);
    // The key is claimed inside the batch transaction: concurrent duplicate
    // deliveries cannot both apply (exactly-once, API §8.3).
    return withIdempotencyTransactional(ctx.sql, request, reply, async (tx) => ({
      status: 200,
      body: await replayPlaylistMutationsTx(tx, body.operations),
    }));
  });

  app.get('/playlists/:playlistId', async (request, reply) => {
    requireAuth(request);
    const id = parseUuidParam((request.params as { playlistId: string }).playlistId, 'playlist');
    const playlist = await getPlaylist(ctx.sql, id);
    if (!playlist) {
      throw errors.notFound('The requested playlist does not exist.', { resource: 'playlist', id });
    }
    return sendJson(request, reply, playlist);
  });

  app.patch('/playlists/:playlistId', async (request, reply) => {
    requireAuth(request);
    const id = parseUuidParam((request.params as { playlistId: string }).playlistId, 'playlist');
    const body = parseBody(playlistPatchSchema, request.body);
    return reply.code(200).send(await patchPlaylist(ctx.sql, id, body));
  });

  app.delete('/playlists/:playlistId', async (request, reply) => {
    requireAuth(request);
    const id = parseUuidParam((request.params as { playlistId: string }).playlistId, 'playlist');
    await deletePlaylist(ctx.sql, id);
    return reply.code(204).send();
  });

  app.get('/playlists/:playlistId/items', async (request, reply) => {
    requireAuth(request);
    const id = parseUuidParam((request.params as { playlistId: string }).playlistId, 'playlist');
    const query = parseQuery(playlistItemQuerySchema, request.query);
    const page = await listPlaylistItems(ctx.sql, id, query);
    return sendJson(request, reply, page);
  });

  app.post('/playlists/:playlistId/items', async (request, reply) => {
    requireAuth(request);
    const id = parseUuidParam((request.params as { playlistId: string }).playlistId, 'playlist');
    const body = parseBody(playlistItemsAddSchema, request.body);
    return withIdempotency(ctx.sql, request, reply, async (conn) => ({
      status: 201,
      body: await inTransaction(conn, () => addPlaylistItemsTx(conn, id, body)),
    }));
  });

  app.patch('/playlists/:playlistId/items', async (request, reply) => {
    requireAuth(request);
    const id = parseUuidParam((request.params as { playlistId: string }).playlistId, 'playlist');
    const body = parseBody(playlistItemsReplaceSchema, request.body);
    return reply.code(200).send(await replacePlaylistItems(ctx.sql, id, body));
  });

  app.delete(
    '/playlists/:playlistId/items/:itemId',
    { },
    async (request, reply) => {
      requireAuth(request);
      const params = request.params as { playlistId: string; itemId: string };
      const playlistId = parseUuidParam(params.playlistId, 'playlist');
      const itemId = parseUuidParam(params.itemId, 'playlist item');
      await removePlaylistItem(ctx.sql, playlistId, itemId);
      return reply.code(204).send();
    },
  );
}
