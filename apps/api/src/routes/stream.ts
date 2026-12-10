import { createReadStream } from 'node:fs';
import { stat } from 'node:fs/promises';
import { join } from 'node:path';
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import type { AppContext } from '../context.js';
import { consume, parseUuidParam, requireAuth } from '../context.js';
import { errors } from '../lib/errors.js';
import { ifNoneMatch } from '../lib/etag.js';
import { mimeForContainer } from '@berrydisco/fs';
import { openLibraryFileReadOnly, resolveLibraryPath } from '@berrydisco/fs';

interface TrackMediaRow {
  id: string;
  title: string;
  container: string;
  sha256: string;
  file_path: string;
  cover_sha256: string | null;
}

interface ByteRange {
  start: number;
  end: number;
}

function parseRange(header: string | undefined, size: number): ByteRange | null | 'unsatisfiable' {
  if (!header) return null;
  if (!header.startsWith('bytes=')) return null;
  if (header.includes(',')) return null; // multi-range: serve the whole file, as documented.

  const match = /^bytes=(\d*)-(\d*)$/.exec(header);
  if (!match) return null;
  const startRaw = match[1] ?? '';
  const endRaw = match[2] ?? '';
  if (!startRaw && !endRaw) return null;

  if (!startRaw) {
    const suffix = Number(endRaw);
    if (!Number.isFinite(suffix) || suffix <= 0) return 'unsatisfiable';
    const start = Math.max(0, size - suffix);
    return { start, end: size - 1 };
  }

  const start = Number(startRaw);
  if (!Number.isFinite(start) || start >= size) return 'unsatisfiable';
  const end = endRaw ? Number(endRaw) : size - 1;
  if (!Number.isFinite(end) || end < start) return 'unsatisfiable';
  return { start, end: Math.min(end, size - 1) };
}

async function loadMedia(ctx: AppContext, id: string): Promise<TrackMediaRow> {
  const rows = await ctx.sql<TrackMediaRow[]>`
    SELECT t.id, t.title, t.container, t.sha256, t.file_path, al.cover_sha256
    FROM tracks t JOIN albums al ON al.id = t.album_id
    WHERE t.id = ${id}
  `;
  if (!rows[0]) {
    throw errors.notFound('The requested track does not exist.', { resource: 'track', id });
  }
  return rows[0];
}

function inlineFilename(title: string, container: string): string {
  const ext = container === 'mp4' ? 'm4a' : container === 'unknown' ? 'bin' : container;
  return `${title}.${ext}`.replace(/[\r\n"]/g, '_');
}

async function sendAudio(
  app: FastifyInstance,
  ctx: AppContext,
  request: FastifyRequest,
  reply: FastifyReply,
  disposition: 'inline' | 'attachment',
): Promise<FastifyReply> {
  requireAuth(request);
  consume(ctx, `stream:${request.auth!.userId}`, 600, 60);
  const id = parseUuidParam((request.params as { trackId: string }).trackId, 'track');
  const row = await loadMedia(ctx, id);

  let path: string;
  try {
    path = await resolveLibraryPath(ctx.libraryRoot, row.file_path);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') {
      throw errors.notFound('The audio file for this track is missing.', {
        resource: 'track',
        id,
        reason: 'file_missing',
      });
    }
    request.log.error({ err: error, trackId: id }, 'stored path rejected');
    throw errors.internal();
  }

  let size: number;
  try {
    size = (await stat(path)).size;
  } catch {
    throw errors.notFound('The audio file for this track is missing.', {
      resource: 'track',
      id,
      reason: 'file_missing',
    });
  }

  const etag = `W/"${row.sha256.slice(0, 16)}"`;
  reply.header('accept-ranges', 'bytes');
  reply.header('etag', etag);
  reply.header('cache-control', 'private, max-age=0, must-revalidate');
  reply.header('content-type', mimeForContainer(row.container));
  const filename = inlineFilename(row.title, row.container);
  const fallback = filename.replace(/[^\x20-\x7e]/g, '_');
  reply.header(
    'content-disposition',
    `${disposition}; filename="${fallback}"; filename*=UTF-8''${encodeURIComponent(filename)}`,
  );

  if (ifNoneMatch(request, etag)) {
    return reply.code(304).send();
  }

  const range = parseRange(request.headers.range, size);
  if (range === 'unsatisfiable') {
    ctx.metrics.increment('berrydisco_stream_range_requests_total', { kind: 'invalid' });
    return reply
      .code(416)
      .header('content-range', `bytes */${size}`)
      .header('accept-ranges', 'bytes')
      .send();
  }
  if (request.method !== 'HEAD') {
    ctx.metrics.increment('berrydisco_stream_range_requests_total', {
      kind: range ? 'range' : 'full',
    });
  }

  const start = range?.start ?? 0;
  const end = range?.end ?? size - 1;
  const length = end - start + 1;
  reply.header('content-length', String(length));
  if (range) reply.header('content-range', `bytes ${start}-${end}/${size}`);
  reply.code(range ? 206 : 200);

  if (request.method === 'HEAD') {
    return reply.send();
  }

  // The FileHandle must stay referenced by the stream. Creating a plain
  // ReadStream with `{ fd: handle.fd }` leaves the handle eligible for GC
  // finalization, which can close the fd under the stream (EBADF, observed in
  // the desktop playback E2E). `createReadStream()` is the documented owner.
  const handle = await openLibraryFileReadOnly(path);
  const stream = handle.createReadStream({ start, end, autoClose: true });
  // Count on `end`, not by attaching a `data` listener: a second listener would
  // switch the stream to flowing mode and break backpressure. An aborted stream
  // therefore sends fewer bytes than the response promised, which is exactly
  // the number worth knowing.
  stream.on('end', () => {
    ctx.metrics.increment(
      'berrydisco_stream_bytes_total',
      { partial: range ? 'true' : 'false' },
      length,
    );
  });
  stream.on('error', (error) => {
    request.log.error({ err: error, trackId: id }, 'stream read failed');
    if (!reply.sent) reply.code(500).send();
    stream.destroy();
  });
  return reply.send(stream);
}

export function registerStreamRoutes(app: FastifyInstance, ctx: AppContext): void {
  const handler = (disposition: 'inline' | 'attachment') => async (
    request: FastifyRequest,
    reply: FastifyReply,
  ) => sendAudio(app, ctx, request, reply, disposition);

  app.get('/tracks/:trackId/stream', handler('inline'));
  app.head('/tracks/:trackId/stream', handler('inline'));
  app.get('/tracks/:trackId/download', handler('attachment'));

  app.get('/tracks/:trackId/cover', async (request, reply) => {
    requireAuth(request);
    consume(ctx, `cover:${request.auth!.userId}`, 600, 60);
    const id = parseUuidParam((request.params as { trackId: string }).trackId, 'track');
    const row = await loadMedia(ctx, id);
    if (!row.cover_sha256) {
      throw errors.notFound('This track has no cover art.', {
        resource: 'track',
        id,
        reason: 'no_cover',
      });
    }
    if (!/^[0-9a-f]{64}$/.test(row.cover_sha256)) {
      throw errors.notFound('This track has no cover art.', {
        resource: 'track',
        id,
        reason: 'no_cover',
      });
    }
    const relative = join('cover', row.cover_sha256.slice(0, 2), `${row.cover_sha256}.jpg`);
    const path = join(ctx.derivedRoot, relative);
    const etag = `W/"${row.cover_sha256.slice(0, 16)}"`;
    reply.header('etag', etag);
    reply.header('cache-control', 'private, max-age=86400');
    if (ifNoneMatch(request, etag)) return reply.code(304).send();
    try {
      await stat(path);
    } catch {
      throw errors.notFound('This track has no cover art.', {
        resource: 'track',
        id,
        reason: 'no_cover',
      });
    }
    reply.type('image/jpeg');
    return reply.send(createReadStream(path));
  });
}
