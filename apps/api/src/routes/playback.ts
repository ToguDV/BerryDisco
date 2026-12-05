import type { FastifyInstance } from 'fastify';
import { playbackEventBatchSchema } from '@berrydisco/contracts';
import type { AppContext } from '../context.js';
import { consume, parseBody, requireAuth } from '../context.js';
import { recordPlaybackEvents } from '../repositories/play-events.js';

export function registerPlaybackRoutes(app: FastifyInstance, ctx: AppContext): void {
  app.post('/playback/events', async (request, reply) => {
    requireAuth(request);
    const body = parseBody(playbackEventBatchSchema, request.body);
    const deviceId = body.events[0]?.deviceId ?? 'unknown';
    consume(ctx, `playback:${deviceId}`, 60, 60);
    const result = await recordPlaybackEvents(ctx.sql, body.events);
    return reply.code(202).send(result);
  });
}
