import { createReadStream } from 'node:fs';
import { stat } from 'node:fs/promises';
import { join } from 'node:path';
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import { QUEUES } from '@berrydisco/db';
import {
  derivativeProfileFor,
  derivativeRelativePath,
  derivativeSize,
  mimeForContainer,
  openLibraryFileReadOnly,
  resolveLibraryPath,
  touchDerivative,
} from '@berrydisco/fs';
import type { AppContext } from '../context.js';
import { consume, parseUuidParam, requireAuth } from '../context.js';
import { errors } from '../lib/errors.js';
import { ifNoneMatch } from '../lib/etag.js';
<<<<<<< HEAD
=======
import { parseRange } from '../lib/ranges.js';
import { mimeForContainer } from '@berrydisco/fs';
import { openLibraryFileReadOnly, resolveLibraryPath } from '@berrydisco/fs';
>>>>>>> feat/contract-gates-coverage

interface TrackMediaRow {
  id: string;
  title: string;
  container: string;
  codec: string;
  sha256: string;
  file_path: string;
  cover_sha256: string | null;
}

<<<<<<< HEAD
interface ByteRange {
  start: number;
  end: number;
}

/**
 * What one media request will send: the stored original, or a transcode derivative that exists in
 * the cache. Both go through the same Range/ETag handler; only the source, its container and its
 * ETag differ (ADR-0021).
 */
interface ServedAudio {
  path: string;
  size: number;
  contentType: string;
  /** Container extension used for the `Content-Disposition` filename. */
  extension: string;
  etag: string;
  source: 'original' | 'derivative';
  profile: string | null;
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

=======
>>>>>>> feat/contract-gates-coverage
async function loadMedia(ctx: AppContext, id: string): Promise<TrackMediaRow> {
  const rows = await ctx.sql<TrackMediaRow[]>`
    SELECT t.id, t.title, t.container, t.codec, t.sha256, t.file_path, al.cover_sha256
    FROM tracks t JOIN albums al ON al.id = t.album_id
    WHERE t.id = ${id}
  `;
  if (!rows[0]) {
    throw errors.notFound('The requested track does not exist.', { resource: 'track', id });
  }
  return rows[0];
}

function containerExtension(container: string): string {
  return container === 'mp4' ? 'm4a' : container === 'unknown' ? 'bin' : container;
}

function inlineFilename(title: string, extension: string): string {
  return `${title}.${extension}`.replace(/[\r\n"]/g, '_');
}

/**
 * Resolve the bytes for a stream request. The derivative is preferred when the cache is enabled
 * and the file exists; otherwise the original is served unchanged (AC-21 stays intact until the
 * derivative exists) and the missing derivative is enqueued once, keyed by digest + profile.
 */
async function resolveServedAudio(
  ctx: AppContext,
  request: FastifyRequest,
  row: TrackMediaRow,
  id: string,
  allowDerivative: boolean,
): Promise<ServedAudio> {
  let originalPath: string;
  try {
    originalPath = await resolveLibraryPath(ctx.libraryRoot, row.file_path);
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

  let originalSize: number;
  try {
    originalSize = (await stat(originalPath)).size;
  } catch {
    throw errors.notFound('The audio file for this track is missing.', {
      resource: 'track',
      id,
      reason: 'file_missing',
    });
  }

  const original: ServedAudio = {
    path: originalPath,
    size: originalSize,
    contentType: mimeForContainer(row.container),
    extension: containerExtension(row.container),
    etag: `W/"${row.sha256.slice(0, 16)}"`,
    source: 'original',
    profile: null,
  };

  if (!allowDerivative || !ctx.config.TRANSCODE_ENABLED) return original;
  const profile = derivativeProfileFor(row.codec);
  if (!profile) return original;

  const derivativePath = join(
    ctx.derivedRoot,
    ...derivativeRelativePath(row.sha256, profile).split('/'),
  );
  const derivativeBytes = await derivativeSize(derivativePath);
  if (derivativeBytes !== null) {
    await touchDerivative(derivativePath);
    return {
      path: derivativePath,
      size: derivativeBytes,
      contentType: profile.mime,
      extension: profile.extension,
      // Derived from the original digest and the profile: the same pair always produces the same
      // bytes, so a derivative survives a cache wipe without invalidating client validators.
      etag: `W/"${profile.name}-${row.sha256.slice(0, 16)}"`,
      source: 'derivative',
      profile: profile.name,
    };
  }

  // The play does not wait for an encode (ADR-0005/ADR-0021). `singletonKey` keeps ten scrobble
  // retries of the same miss from queueing ten identical ffmpeg runs.
  void ctx
    .enqueue(
      QUEUES.mediaDerivative,
      { trackId: id, profile: profile.name },
      { singletonKey: `derivative:${row.sha256}:${profile.name}` },
    )
    .catch((error: unknown) => {
      request.log.warn({ err: error, trackId: id }, 'could not enqueue media.derivative');
    });

  return original;
}

async function sendAudio(
  app: FastifyInstance,
  ctx: AppContext,
  request: FastifyRequest,
  reply: FastifyReply,
  disposition: 'inline' | 'attachment',
  allowDerivative: boolean,
): Promise<FastifyReply> {
  requireAuth(request);
  consume(ctx, `stream:${request.auth!.userId}`, 600, 60);
  const id = parseUuidParam((request.params as { trackId: string }).trackId, 'track');
  const row = await loadMedia(ctx, id);
  const served = await resolveServedAudio(ctx, request, row, id, allowDerivative);

  reply.header('accept-ranges', 'bytes');
  reply.header('etag', served.etag);
  reply.header('cache-control', 'private, max-age=0, must-revalidate');
  reply.header('content-type', served.contentType);
  reply.header('x-berry-audio-source', served.source);
  if (served.profile) reply.header('x-berry-transcode-profile', served.profile);

  const filename = inlineFilename(row.title, served.extension);
  const fallback = filename.replace(/[^\x20-\x7e]/g, '_');
  reply.header(
    'content-disposition',
    `${disposition}; filename="${fallback}"; filename*=UTF-8''${encodeURIComponent(filename)}`,
  );

  if (ifNoneMatch(request, served.etag)) {
    return reply.code(304).send();
  }

  const range = parseRange(request.headers.range, served.size);
  if (range === 'unsatisfiable') {
    ctx.metrics.increment('berrydisco_stream_range_requests_total', { kind: 'invalid' });
    return reply
      .code(416)
      .header('content-range', `bytes */${served.size}`)
      .header('accept-ranges', 'bytes')
      .send();
  }
  if (request.method !== 'HEAD') {
    ctx.metrics.increment('berrydisco_stream_range_requests_total', {
      kind: range ? 'range' : 'full',
    });
  }

  const start = range?.start ?? 0;
  const end = range?.end ?? served.size - 1;
  const length = end - start + 1;
  reply.header('content-length', String(length));
  if (range) reply.header('content-range', `bytes ${start}-${end}/${served.size}`);
  reply.code(range ? 206 : 200);

  if (request.method === 'HEAD') {
    return reply.send();
  }

  // The FileHandle must stay referenced by the stream. Creating a plain
  // ReadStream with `{ fd: handle.fd }` leaves the handle eligible for GC
  // finalization, which can close the fd under the stream (EBADF, observed in
  // the desktop playback E2E). `createReadStream()` is the documented owner.
  const handle = await openLibraryFileReadOnly(served.path);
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
  const handler = (disposition: 'inline' | 'attachment', allowDerivative: boolean) => async (
    request: FastifyRequest,
    reply: FastifyReply,
  ) => sendAudio(app, ctx, request, reply, disposition, allowDerivative);

  // `/stream` may answer with a cache derivative; `/download` is the "my original file" route
  // and never substitutes a transcode (ADR-0021, API.md §8).
  app.get('/tracks/:trackId/stream', handler('inline', true));
  app.head('/tracks/:trackId/stream', handler('inline', true));
  app.get('/tracks/:trackId/download', handler('attachment', false));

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
