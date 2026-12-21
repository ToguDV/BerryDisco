import type { FastifyInstance } from 'fastify';
import { trackPatchSchema, trackQuerySchema, tracksDeleteSchema } from '@berrydisco/contracts';
import type { AppContext } from '../context.js';
import { consume, parseBody, parseQuery, parseUuidParam, requireAuth } from '../context.js';
import { sendJson } from '../lib/etag.js';
import { withIdempotency } from '../lib/idempotency.js';
import {
  deleteTrack,
  deleteTracksOn,
  listTracks,
  patchTrack,
  requireTrack,
} from '../repositories/tracks.js';

export function registerTrackRoutes(app: FastifyInstance, ctx: AppContext): void {
  app.get('/tracks', async (request, reply) => {
    requireAuth(request);
    consume(ctx, `tracks:${request.auth!.userId}`, 600, 60);
    const query = parseQuery(trackQuerySchema, request.query);
    const page = await listTracks(ctx.sql, { query });
    return sendJson(request, reply, page);
  });

  app.get('/tracks/:trackId', async (request, reply) => {
    requireAuth(request);
    const id = parseUuidParam((request.params as { trackId: string }).trackId, 'track');
    const track = await requireTrack(ctx.sql, id);
    return sendJson(request, reply, track);
  });

  app.patch('/tracks/:trackId', async (request, reply) => {
    requireAuth(request);
    const id = parseUuidParam((request.params as { trackId: string }).trackId, 'track');
    const patch = parseBody(trackPatchSchema, request.body);
    const { track, tagWriteRevision } = await patchTrack(ctx.sql, id, patch);
    // The file rewrite is a worker job: the request must not block on disk I/O
    // (ADR-0015). The row is already `pending`, so a failed enqueue is retried by
    // the library.gc reaper rather than failing an edit that did happen.
    try {
      await ctx.enqueue('tags.write', { trackId: id, revision: tagWriteRevision });
    } catch (error) {
      request.log.warn({ err: error, trackId: id }, 'could not enqueue tags.write');
    }
    return reply.code(200).send(track);
  });

  app.delete('/tracks/:trackId', async (request, reply) => {
    requireAuth(request);
    const id = parseUuidParam((request.params as { trackId: string }).trackId, 'track');
    const query = request.query as { deleteFiles?: string };
    const deleteFiles = query.deleteFiles === 'true' || query.deleteFiles === '1';
    await deleteTrack(ctx.sql, id, deleteFiles, ctx.libraryRoot);
    return reply.code(204).send();
  });

  /**
   * The batch form the clients use: one selection is one confirmation and one request
   * (`API.md` §8.2). Registered before nothing in particular — Fastify prefers the static
   * segment over `/tracks/:trackId`, so an id is never mistaken for "delete".
   */
  app.post('/tracks/delete', async (request, reply) => {
    requireAuth(request);
    consume(ctx, `tracks:delete:${request.auth!.userId}`, 60, 60);
    const body = parseBody(tracksDeleteSchema, request.body);
    return withIdempotency(ctx.sql, request, reply, async (conn) => {
      const deleteFiles = body.deleteFiles === true;
      const result = await deleteTracksOn(conn, body.trackIds, deleteFiles, ctx.libraryRoot);
      return { status: 200, body: { ...result, deleteFiles } };
    });
  });
}
