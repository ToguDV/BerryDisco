import { createHash } from 'node:crypto';
import { createWriteStream } from 'node:fs';
import { mkdir, rename, rm, stat } from 'node:fs/promises';
import { join } from 'node:path';
import type { FastifyInstance } from 'fastify';
import {
  CHUNK_SIZE_BYTES,
  completeUploadSchema,
  importIdsQuerySchema,
  uploadInitSchema,
  type ImportJob,
  type UploadSession,
} from '@berrydisco/contracts';
import { findTrackIdByContentHash, uuidv7, type Sql } from '@berrydisco/db';
import { isAllowedExtension, sanitizeDisplayFilename } from '@berrydisco/fs';
import type { AppContext } from '../context.js';
import { consume, parseBody, parseQuery, parseUuidParam, requireAuth } from '../context.js';
import { errors, ApiError } from '../lib/errors.js';
import { withIdempotency } from '../lib/idempotency.js';
import {
  assertFreeSpace,
  chunkPath,
  ensureUploadDirectory,
  expectedChunkCount,
  hashUploadChunks,
  parseContentRange,
  removeUploadDirectory,
  uploadDirectory,
} from '../lib/uploads.js';
import {
  countOpenUploadSessions,
  createImportJob,
  createUploadRecord,
  finishImportJob,
  getImportJob,
  getUploadRecord,
  getUploadState,
  inTransaction,
  listImportJobs,
  mapImportJob,
  mapUploadSession,
  markUploadCancelled,
  markUploadCompleted,
  markUploadExpired,
  resetUploadCompletion,
  storeChunk,
  type UploadState,
} from '../repositories/uploads.js';

const CHUNK_BODY_LIMIT = CHUNK_SIZE_BYTES + 1;

/**
 * SECURITY §5.3 / ADR-0004 amendment. `POST /uploads` used to be 60 per hour,
 * which is smaller than a library: the 61st file of an import was answered 429
 * and the remaining 979 were never sent. Creating a session is the cheap step
 * (the expensive ones — bytes and disk — are bounded by `maxUploadBytes`,
 * `assertFreeSpace` and the per-session chunk budget), so the rate that matters
 * is only high enough to stop a runaway retry loop, while the *open session*
 * cap below is what bounds the inbox.
 */
const SESSION_LIMIT_PER_HOUR = 3_600;

/** Staged, unfinished sessions the server will hold at once (64 × 2 GiB worst case). */
const MAX_OPEN_SESSIONS = 64;

/** How long a client waits for an open slot; a session frees one within seconds. */
const OPEN_SESSION_RETRY_AFTER_SEC = 30;

/** `GET /imports/{id}` is polled per job, so it is budgeted per job, not per account. */
const IMPORT_POLLS_PER_HOUR = 600;

/**
 * `GET /imports?ids=` is the batch poll: one request answers every importing
 * row on a tick, so it is budgeted per account (there is one account) rather
 * than per job. The cadence it has to carry is `POLL_FAST_MS`/`POLL_SLOW_MS` in
 * `apps/desktop/src/main/upload-engine.ts` — 1 Hz for 30 s, then 1 per 5 s — and
 * a request holds at most 100 ids, so a 500-row import peaks at five requests a
 * second for the first 30 s and settles at one: ~3 700 requests in the first
 * hour of continuous importing, against the 3 600 the single-job budget would
 * have allowed. (measured 2026-12-07 against the engine's constants).
 */
const IMPORT_BATCH_POLLS_PER_HOUR = 7_200;

/**
 * The inbox is the only unbounded resource an upload can grow. `assertFreeSpace`
 * bounds the bytes; this bounds the number of half-finished sessions, which is
 * what a retry loop with fresh idempotency keys would otherwise multiply.
 */
async function assertOpenSessionBudget(sql: Sql): Promise<void> {
  if ((await countOpenUploadSessions(sql)) < MAX_OPEN_SESSIONS) return;
  throw new ApiError(
    429,
    'rate_limited',
    'Too many upload sessions are open. Finish or cancel one.',
    { reason: 'too_many_open_sessions', maxOpenSessions: MAX_OPEN_SESSIONS },
    { 'retry-after': String(OPEN_SESSION_RETRY_AFTER_SEC) },
  );
}

function extensionOf(filename: string): string {
  const dot = filename.lastIndexOf('.');
  return dot === -1 ? '' : filename.slice(dot + 1).toLowerCase();
}

/**
 * `openapi.yaml` getUpload: "A session that expired or was cancelled returns
 * 404", and uploadChunk/completeUpload promise the same on later use. Only
 * `completed` is a 409 (the import owns the files at that point), and the 200
 * for a completed session on `GET` is what tells a resuming client the upload
 * already finished.
 */
function requireLiveSession(row: UploadState): void {
  if (row.status === 'expired') {
    throw errors.notFound('The upload session has expired.', {
      resource: 'upload',
      id: row.id,
      reason: 'upload_expired',
    });
  }
  if (row.status === 'cancelled') {
    throw errors.notFound('The upload session was cancelled.', {
      resource: 'upload',
      id: row.id,
      reason: 'upload_cancelled',
    });
  }
}

function requireOpenUpload(row: UploadState): void {
  if (row.status === 'completed') {
    throw errors.conflict('This upload session is already completed.', {
      reason: 'upload_already_completed',
    });
  }
}

/**
 * Expires an open session whose 48 h window passed, discards its staged bytes and
 * answers the documented 404. Every request after it must answer 404 too, which
 * `requireLiveSession` does for the `expired` status this write leaves behind.
 */
async function expireSession(ctx: AppContext, sql: Sql, id: string): Promise<never> {
  await markUploadExpired(sql, id);
  await removeUploadDirectory(ctx, id);
  throw errors.notFound('The upload session has expired.', {
    resource: 'upload',
    id,
    reason: 'upload_expired',
  });
}

/**
 * Writes one chunk to a temporary name inside the session directory and renames it
 * over `target`, so a reader never sees a half-written chunk. The temporary file is
 * removed when the write fails (ENOSPC, EACCES).
 */
async function writeChunkFile(
  ctx: AppContext,
  uploadId: string,
  index: number,
  target: string,
  body: Buffer,
): Promise<void> {
  const temp = join(uploadDirectory(ctx, uploadId), `.${index}.${uuidv7()}.tmp`);
  try {
    await new Promise<void>((resolve, reject) => {
      const out = createWriteStream(temp, { flags: 'wx', mode: 0o640 });
      out.once('error', reject);
      out.once('finish', resolve);
      out.end(body);
    });
    await rename(temp, target);
  } catch (error) {
    await rm(temp, { force: true }).catch(() => undefined);
    throw error;
  }
}

export function registerUploadRoutes(app: FastifyInstance, ctx: AppContext): void {
  app.addContentTypeParser(
    'application/octet-stream',
    { parseAs: 'buffer', bodyLimit: CHUNK_BODY_LIMIT },
    (_request, body, done) => done(null, body),
  );

  app.post('/uploads', async (request, reply) => {
    requireAuth(request);
    consume(ctx, `uploads:${request.auth!.userId}`, SESSION_LIMIT_PER_HOUR, 3600);
    const body = parseBody(uploadInitSchema, request.body);

    const size = body.sizeBytes;
    if (size > ctx.config.maxUploadBytes) {
      throw errors.payloadTooLarge('The file exceeds limits.maxUploadBytes.', {
        maxUploadBytes: ctx.config.maxUploadBytes,
      });
    }
    const extension = extensionOf(body.filename);
    if (!isAllowedExtension(body.filename, ctx.config.allowedCodecs)) {
      throw errors.unsupportedCodec(
        `The .${extension || 'unknown'} container is not supported. Allowed: ${ctx.config.allowedCodecs.join(', ')}.`,
        { detectedCodec: extension || 'unknown', allowedCodecs: ctx.config.allowedCodecs },
      );
    }

    let duplicateTrackId: string | null = null;
    if (body.sha256) {
      duplicateTrackId = await findTrackIdByContentHash(ctx.sql, body.sha256);
    }
    if (!duplicateTrackId) await assertFreeSpace(ctx);

    return withIdempotency(ctx.sql, request, reply, async (conn) => {
      // Inside the idempotent handler: replaying a known key returns its session
      // and must not be measured against the open-session cap.
      await assertOpenSessionBudget(conn);
      const row = await createUploadRecord(conn, {
        filename: sanitizeDisplayFilename(body.filename),
        sizeBytes: size,
        contentType: body.contentType ?? null,
        sha256: body.sha256 ?? null,
        albumHint: body.albumHint ?? null,
        chunkCount: expectedChunkCount(size),
        duplicateTrackId,
      });
      const session: UploadSession = mapUploadSession(row);
      return { status: 201, body: session };
    });
  });

  app.get('/uploads/:uploadId', async (request, reply) => {
    requireAuth(request);
    const id = parseUuidParam((request.params as { uploadId: string }).uploadId, 'upload');
    const row = await getUploadRecord(ctx.sql, id);
    if (!row) throw errors.notFound('The upload session does not exist.', { resource: 'upload', id });
    if (row.status === 'open' && new Date(row.expires_at).getTime() <= Date.now()) {
      await expireSession(ctx, ctx.sql, id);
    }
    requireLiveSession(row);
    return reply.code(200).send(mapUploadSession(row));
  });

  app.put(
    '/uploads/:uploadId/chunks/:index',
    { },
    async (request, reply) => {
      requireAuth(request);
      const params = request.params as { uploadId: string; index: string };
      const id = parseUuidParam(params.uploadId, 'upload');
      consume(ctx, `chunks:${id}`, 1200, 3600);

      const row = await getUploadState(ctx.sql, id);
      if (!row) throw errors.notFound('The upload session does not exist.', { resource: 'upload', id });
      if (row.status === 'open' && new Date(row.expires_at).getTime() <= Date.now()) {
        await expireSession(ctx, ctx.sql, id);
      }
      requireLiveSession(row);
      requireOpenUpload(row);
      if (row.duplicate_track_id) {
        throw errors.conflict('This upload is already in the library.', {
          reason: 'already_exists',
          existingTrackId: row.duplicate_track_id,
        });
      }

      const index = Number(params.index);
      if (!Number.isInteger(index) || index < 0 || index >= row.chunk_count) {
        throw errors.invalidRequest('Chunk index is outside the session.', {
          reason: 'chunk_index_out_of_range',
        });
      }
      const contentRange = request.headers['content-range'];
      if (!contentRange || Array.isArray(contentRange)) {
        throw errors.invalidRequest('Content-Range is required on chunk uploads.', {
          reason: 'missing_content_range',
        });
      }
      const range = parseContentRange(contentRange);
      const expectedStart = index * row.chunk_size;
      const expectedEnd = Math.min(expectedStart + row.chunk_size - 1, Number(row.declared_size) - 1);
      if (
        range.start !== expectedStart ||
        range.end !== expectedEnd ||
        range.total !== Number(row.declared_size)
      ) {
        throw errors.invalidRequest('Content-Range does not match this chunk.', {
          reason: 'content_range_mismatch',
          expectedStart,
          expectedEnd,
          expectedTotal: Number(row.declared_size),
        });
      }

      const body = request.body;
      if (!Buffer.isBuffer(body)) {
        throw errors.invalidRequest('Chunk bodies must be application/octet-stream.', {
          reason: 'invalid_chunk_body',
        });
      }
      const expectedLength = range.end - range.start + 1;
      if (body.length !== expectedLength) {
        throw errors.invalidRequest('Chunk length does not match Content-Range.', {
          reason: 'content_range_length_mismatch',
          expectedLength,
          receivedLength: body.length,
        });
      }
      if (body.length > CHUNK_SIZE_BYTES) {
        throw errors.payloadTooLarge('A chunk may not exceed 8 MiB.', {
          maxChunkBytes: CHUNK_SIZE_BYTES,
        });
      }

      const sha256 = createHash('sha256').update(body).digest('hex');
      const target = chunkPath(ctx, id, index);
      await ensureUploadDirectory(ctx, id);

      // The filesystem is the payload and Postgres is the index (AGENTS.md §2.6):
      // a row that says "chunk n is stored" must not become visible before the
      // bytes are at `target`. The old order committed `storeChunk` first, so a
      // crash or a failed write between that statement and the rename left a
      // session whose resume list skipped a chunk that was not there, and
      // `/complete` answered 400 upload_incomplete until the 48 h expiry.
      //
      // One transaction per chunk keeps the single-statement row write and binds
      // it to the rename: the insert (and its unique index) serialises concurrent
      // writers of one index, the file is in place before `COMMIT`, and a failed
      // write rolls the row back with `bytes_received` unchanged.
      await ctx.sql.begin(async (tx) => {
        const write = await storeChunk(tx as unknown as Sql, id, index, body.length, sha256);
        if (write.outcome === 'existing-different') {
          throw errors.conflict('This chunk is already stored with different bytes.', {
            reason: 'chunk_mismatch',
          });
        }
        // A retried index whose digest matches is a no-op (`API.md` §7.1). The
        // file is only re-written when it is missing: the repair path for a chunk
        // whose file was lost after its row was committed.
        if (write.outcome === 'existing-identical' && (await stat(target).catch(() => null))) {
          return;
        }
        await writeChunkFile(ctx, id, index, target, body);
      });
      return reply.code(204).send();
    },
  );

  app.delete('/uploads/:uploadId', async (request, reply) => {
    requireAuth(request);
    const id = parseUuidParam((request.params as { uploadId: string }).uploadId, 'upload');
    const row = await getUploadRecord(ctx.sql, id);
    if (!row) throw errors.notFound('The upload session does not exist.', { resource: 'upload', id });
    if (row.status === 'completed') {
      throw errors.conflict('A completed upload cannot be cancelled.', {
        reason: 'upload_already_completed',
      });
    }
    await markUploadCancelled(ctx.sql, id);
    await removeUploadDirectory(ctx, id);
    return reply.code(204).send();
  });

  app.post('/uploads/:uploadId/complete', async (request, reply) => {
    requireAuth(request);
    const id = parseUuidParam((request.params as { uploadId: string }).uploadId, 'upload');
    const body = parseBody(completeUploadSchema, request.body);

    return withIdempotency(ctx.sql, request, reply, async (conn) => {
      const row = await getUploadRecord(conn, id);
      if (!row) throw errors.notFound('The upload session does not exist.', { resource: 'upload', id });
      if (row.status === 'open' && new Date(row.expires_at).getTime() <= Date.now()) {
        await expireSession(ctx, conn, id);
      }
      requireLiveSession(row);
      requireOpenUpload(row);
      if (row.duplicate_track_id) {
        return {
          status: 201,
          body: mapUploadSession(row),
        };
      }

      const size = Number(row.declared_size);
      const complete =
        row.receivedChunks.length === row.chunk_count && Number(row.bytes_received) === size;
      if (!complete) {
        throw errors.invalidRequest('The upload is missing one or more chunks.', {
          reason: 'upload_incomplete',
          receivedChunks: row.receivedChunks,
          chunkCount: row.chunk_count,
          receivedBytes: Number(row.bytes_received),
          sizeBytes: size,
        });
      }

      let actualSha: string;
      try {
        actualSha = await hashUploadChunks(ctx, id, row.chunk_count);
      } catch {
        throw errors.invalidRequest('The upload is missing one or more chunk files.', {
          reason: 'upload_incomplete',
        });
      }
      if (
        (body.sha256 && body.sha256 !== actualSha) ||
        (row.sha256_declared && row.sha256_declared !== actualSha)
      ) {
        await markUploadCancelled(ctx.sql, id);
        await removeUploadDirectory(ctx, id);
        throw errors.validation('The file digest does not match the declared sha256.', {
          reason: 'checksum_mismatch',
          expectedSha256: body.sha256 ?? row.sha256_declared,
          actualSha256: actualSha,
        });
      }

      // ARCHITECTURE §6 / ADR-0015: every duplicate lookup consults both `tracks.sha256` and
      // `track_content_hashes`, so a copy taken before a tag edit still resolves to the track.
      const duplicateTrackId = await findTrackIdByContentHash(conn, actualSha);
      if (duplicateTrackId) {
        await markUploadCompleted(conn, id, actualSha, duplicateTrackId);
        await removeUploadDirectory(ctx, id);
        return {
          status: 409,
          body: {
            error: {
              code: 'duplicate_track',
              message: 'This file is already in your library.',
              details: { existingTrackId: duplicateTrackId },
              requestId: request.id,
            },
          },
        };
      }

      // ADR-0003: the session's completion and its import job are one unit. The
      // enqueue cannot join that transaction (pg-boss keeps its own pool), so a
      // failed send is compensated below instead of leaving a `completed` upload
      // with a permanently `queued` job (RUNBOOK §4: the count must reach 0).
      const importRow = await inTransaction(conn, async () => {
        await markUploadCompleted(conn, id, actualSha, null);
        return createImportJob(conn, id);
      });
      try {
        await ctx.enqueue('import.upload', { importId: importRow.id, uploadId: id });
      } catch (error) {
        await inTransaction(conn, async () => {
          await finishImportJob(conn, importRow.id, {
            status: 'failed',
            errorCode: 'internal_error',
            errorMessage: 'The import job could not be queued.',
          });
          await resetUploadCompletion(conn, id, 'open');
        }).catch((compensation: unknown) => {
          request.log.error(
            { err: compensation, uploadId: id, importId: importRow.id },
            'could not undo the completed upload after a failed enqueue',
          );
        });
        request.log.error(
          { err: error, uploadId: id, importId: importRow.id },
          'could not enqueue import.upload',
        );
        throw errors.internal('The import job could not be queued.');
      }
      const job: ImportJob = mapImportJob(importRow);
      return {
        status: 202,
        body: job,
        headers: { 'Retry-After': '1' },
      };
    });
  });

  app.get('/imports/:importId', async (request, reply) => {
    requireAuth(request);
    const id = parseUuidParam((request.params as { importId: string }).importId, 'import');
    consume(ctx, `import-poll:${id}`, IMPORT_POLLS_PER_HOUR, 3600);
    const job = await getImportJob(ctx.sql, id);
    if (!job) throw errors.notFound('The import job does not exist.', { resource: 'import', id });
    if (job.status === 'queued' || job.status === 'running') {
      reply.header('retry-after', '1');
    }
    return reply.code(200).send(job);
  });

  /**
   * The batch poll. It reuses the single-id read's query (`listImportJobs`) and
   * its `Retry-After: 1` while anything is unsettled, and it is scoped like the
   * transfer routes: its own bucket, never the 600/min read window (`app.ts`,
   * `isScopedTransfer`). The bucket is spent before the query string is parsed,
   * so a malformed `ids` still costs its unit.
   */
  app.get('/imports', async (request, reply) => {
    requireAuth(request);
    consume(ctx, `import-polls:${request.auth!.userId}`, IMPORT_BATCH_POLLS_PER_HOUR, 3600);
    const query = parseQuery(importIdsQuerySchema, request.query);
    const items = await listImportJobs(ctx.sql, query.ids);
    if (items.some((job) => job.status === 'queued' || job.status === 'running')) {
      reply.header('retry-after', '1');
    }
    return reply.code(200).send({ items });
  });

  app.post('/imports', async (request, reply) => {
    requireAuth(request);
    consume(ctx, `imports:${request.auth!.userId}`, 60, 3600);
    await assertFreeSpace(ctx);

    const part = await request.file();
    if (!part) {
      throw errors.validation('A file part is required.', {
        fields: [{ path: 'file', message: 'missing file' }],
      });
    }
    const filename = sanitizeDisplayFilename(part.filename || 'upload');
    if (!isAllowedExtension(filename, ctx.config.allowedCodecs)) {
      part.file.resume();
      throw errors.unsupportedCodec(
        `The .${extensionOf(filename) || 'unknown'} container is not supported.`,
        { detectedCodec: extensionOf(filename) || 'unknown', allowedCodecs: ctx.config.allowedCodecs },
      );
    }

    const uploadId = uuidv7();
    await mkdir(uploadDirectory(ctx, uploadId), { recursive: true, mode: 0o750 });
    const target = join(uploadDirectory(ctx, uploadId), '0.part');
    const hash = createHash('sha256');
    let bytes = 0;
    try {
      const out = createWriteStream(target, { flags: 'wx', mode: 0o640 });
      // SEC-13: refuse the part and leave nothing behind. The multipart limit is
      // one byte above the cap so this branch sees the overflow byte instead of
      // busboy silently truncating the file into a valid-looking short one.
      const rejectOversize = async (): Promise<never> => {
        out.destroy();
        await rm(target, { force: true });
        throw errors.payloadTooLarge('The file exceeds limits.maxUploadBytes.', {
          maxUploadBytes: ctx.config.maxUploadBytes,
        });
      };
      for await (const raw of part.file) {
        const chunk = Buffer.from(raw as Buffer);
        bytes += chunk.length;
        if (bytes > ctx.config.maxUploadBytes) await rejectOversize();
        hash.update(chunk);
        if (!out.write(chunk)) {
          await new Promise<void>((resolve, reject) => {
            const onDrain = () => {
              out.off('error', onError);
              resolve();
            };
            const onError = (error: Error) => {
              out.off('drain', onDrain);
              reject(error);
            };
            out.once('drain', onDrain);
            out.once('error', onError);
          });
        }
      }
      // A truncated part is never a complete file, whatever the byte count says.
      if (part.file.truncated) await rejectOversize();
      await new Promise<void>((resolve, reject) => {
        const onFinish = () => {
          out.off('error', onError);
          resolve();
        };
        const onError = (error: Error) => {
          out.off('finish', onFinish);
          reject(error);
        };
        out.once('finish', onFinish);
        out.once('error', onError);
        out.end();
      });
    } catch (error) {
      await removeUploadDirectory(ctx, uploadId);
      throw error;
    }

    const sha256 = hash.digest('hex');
    const existingTrackId = await findTrackIdByContentHash(ctx.sql, sha256);
    if (existingTrackId) {
      await removeUploadDirectory(ctx, uploadId);
      throw errors.duplicateTrack('This file is already in your library.', existingTrackId);
    }

    // ADR-0003: the upload row, its completion and the import job commit as one
    // unit; the enqueue is compensated if pg-boss cannot take the job.
    const importRow = await ctx.sql.begin(async (tx) => {
      const txSql = tx as unknown as Sql;
      await createUploadRecord(txSql, {
        id: uploadId,
        filename,
        sizeBytes: bytes,
        contentType: part.mimetype,
        sha256,
        chunkCount: 1,
        status: 'completed',
      });
      await markUploadCompleted(txSql, uploadId, sha256, null);
      return createImportJob(txSql, uploadId);
    });
    try {
      await ctx.enqueue('import.upload', { importId: importRow.id, uploadId });
    } catch (error) {
      await ctx.sql
        .begin(async (tx) => {
          const txSql = tx as unknown as Sql;
          await finishImportJob(txSql, importRow.id, {
            status: 'failed',
            errorCode: 'internal_error',
            errorMessage: 'The import job could not be queued.',
          });
          await resetUploadCompletion(txSql, uploadId, 'cancelled');
        })
        .catch((compensation: unknown) => {
          request.log.error(
            { err: compensation, uploadId, importId: importRow.id },
            'could not undo the import after a failed enqueue',
          );
        });
      // This session has no resumable identity: the client re-posts the file, so
      // its staged copy is discarded instead of holding one of the 64 open slots.
      await removeUploadDirectory(ctx, uploadId);
      request.log.error({ err: error, uploadId, importId: importRow.id }, 'could not enqueue import.upload');
      throw errors.internal('The import job could not be queued.');
    }
    const job: ImportJob = mapImportJob(importRow);
    return reply.code(202).header('retry-after', '1').send(job);
  });
}
