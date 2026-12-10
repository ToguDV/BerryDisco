import type { FastifyInstance } from 'fastify';
import {
  recommendationQuerySchema,
  recommendationRadioQuerySchema,
} from '@berrydisco/contracts';
import type { AppContext } from '../context.js';
import { parseQuery, requireAuth } from '../context.js';
import { sendJson } from '../lib/etag.js';
import {
  discoveryMix,
  forgottenFavourites,
  radio,
} from '../repositories/recommendations.js';

export function registerRecommendationRoutes(app: FastifyInstance, ctx: AppContext): void {
  app.get('/recommendations/radio', async (request, reply) => {
    requireAuth(request);
    const query = parseQuery(recommendationRadioQuerySchema, request.query);
    return sendJson(request, reply, await radio(ctx.sql, query));
  });

  app.get('/recommendations/forgotten', async (request, reply) => {
    requireAuth(request);
    const query = parseQuery(recommendationQuerySchema, request.query);
    return sendJson(request, reply, await forgottenFavourites(ctx.sql, query));
  });

  app.get('/recommendations/discovery', async (request, reply) => {
    requireAuth(request);
    const query = parseQuery(recommendationQuerySchema, request.query);
    return sendJson(request, reply, await discoveryMix(ctx.sql, query));
  });
}
