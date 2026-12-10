import type { FastifyInstance } from 'fastify';
import { playbackEventBatchSchema, playbackResumeQuerySchema, type PlaybackResumeList } from '@berrydisco/contracts';
import type { AppContext } from '../context.js';
import { consume, parseBody, parseQuery, requireAuth } from '../context.js';
import { sendJson } from '../lib/etag.js';
import { nowIso } from '../lib/time.js';
import { recordPlaybackEvents } from '../repositories/play-events.js';
import { playbackResume } from '../repositories/stats.js';

export function registerPlaybackRoutes(app: FastifyInstance, ctx: AppContext): void {
  app.post('/playback/events', async (request, reply) => {
    requireAuth(request);
    const body = parseBody(playbackEventBatchSchema, request.body);
    const deviceId = body.events[0]?.deviceId ?? 'unknown';
    consume(ctx, `playback:${deviceId}`, 60, 60);
    const result = await recordPlaybackEvents(ctx.sql, body.events);
    return reply.code(202).send(result);
  });

  app.get('/server/playback', async (request, reply) => {
    requireAuth(request);
    const query = parseQuery(playbackResumeQuerySchema, request.query);
    const items = await playbackResume(ctx.sql, query);
    const body: PlaybackResumeList = { items, generatedAt: nowIso() };
    return sendJson(request, reply, body, 200, items);
  });
}
