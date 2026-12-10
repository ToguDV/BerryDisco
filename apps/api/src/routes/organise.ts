import type { FastifyInstance } from 'fastify';
import {
  organiseApplySchema,
  organisePlanQuerySchema,
  type OrganisePlan,
} from '@berrydisco/contracts';
import { listOrganiseTrackRows } from '@berrydisco/db';
import { libraryExtension, planOrganise, type OrganiseTrack } from '@berrydisco/fs';
import type { AppContext } from '../context.js';
import { consume, parseBody, parseQuery, requireAuth } from '../context.js';
import { errors } from '../lib/errors.js';
import { nowIso } from '../lib/time.js';

/**
 * `organise library` (M3): a dry-run plan and a separate, explicit apply.
 *
 * The dry-run reads the index only — a `readdir` per destination album on the
 * request path would put a network mount between the user and their library, so
 * the worker re-checks the disk right before each rename. The planner itself is
 * in `@berrydisco/fs` and is shared with the worker, which is why the two
 * cannot disagree about the canonical tree or the collision policy.
 */
export function registerOrganiseRoutes(app: FastifyInstance, ctx: AppContext): void {
  app.get('/library/organise/plan', async (request, reply) => {
    requireAuth(request);
    consume(ctx, `organise:${request.auth!.userId}`, 30, 60);
    const { limit } = parseQuery(organisePlanQuerySchema, request.query);

    const rows = await listOrganiseTrackRows(ctx.sql);
    const tracks: OrganiseTrack[] = rows.map((row) => ({
      id: row.id,
      filePath: row.file_path,
      albumArtist: row.album_artist_name,
      album: row.album_title,
      title: row.title,
      trackNo: row.track_no,
      discNo: row.disc_no,
      extension: libraryExtension(row.file_path, row.container),
    }));
    const plan = planOrganise(
      tracks,
      rows.map((row) => row.file_path),
    );
    const entries = plan.entries.slice(0, limit);

    const body: OrganisePlan = {
      generatedAt: nowIso(),
      summary: {
        tracks: tracks.length,
        moves: plan.entries.length,
        unchanged: plan.unchanged,
        collisions: plan.collisions,
        blocked: plan.blocked,
      },
      truncated: plan.entries.length > entries.length,
      entries: entries.map((entry) => ({
        trackId: entry.trackId,
        from: entry.from,
        to: entry.to,
        collision: entry.collision,
      })),
    };
    // The plan is derived from mutable state; a cached diff would be a lie.
    reply.header('cache-control', 'no-store');
    return reply.code(200).send(body);
  });

  app.post('/library/organise/apply', async (request, reply) => {
    requireAuth(request);
    // Moving a user's files is not something a retry loop should trigger. One
    // apply per ten seconds is enough for a single user and keeps a runaway
    // client from queueing twenty sweeps of the same library.
    consume(ctx, `organise:apply:${request.auth!.userId}`, 6, 60);
    parseBody(organiseApplySchema, request.body);

    const jobId = await ctx.enqueue('library.organise', {});
    if (!jobId) {
      throw errors.unavailable('The job queue is not available; nothing was moved.', {
        reason: 'job_queue_unavailable',
      });
    }
    // No `Retry-After`: this is a fire-and-forget enqueue (the `jobId` is the
    // handle), and honouring a retry hint on a 202 with a generic HTTP client
    // would queue a second sweep of the same library one second later.
    return reply.code(202).send({ status: 'queued', jobId, queuedAt: nowIso() });
  });
}
