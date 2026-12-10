import type { FastifyInstance } from 'fastify';
import { searchQuerySchema } from '@berrydisco/contracts';
import type { AppContext } from '../context.js';
import { consume, parseQuery, requireAuth } from '../context.js';
import { searchLibrary } from '../repositories/search.js';

export function registerSearchRoutes(app: FastifyInstance, ctx: AppContext): void {
  app.get('/search', async (request, reply) => {
    requireAuth(request);
    // Search is the expensive read in the contract's table (API.md §11): 120/min per account.
    consume(ctx, `search:${request.auth!.userId}`, 120, 60);
    const query = parseQuery(searchQuerySchema, request.query);
    const results = await searchLibrary(ctx.sql, query);
    // No ETag: a page is a function of an opaque cursor and changes with the library, so a
    // revalidation hit would be rare and a stale 304 worse than the round trip.
    return reply.code(200).send(results);
  });
}
