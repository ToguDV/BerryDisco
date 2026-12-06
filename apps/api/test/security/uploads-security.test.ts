/* eslint-disable no-control-regex -- the cases below assert that control characters are stripped */
/**
 * SEC-07, SEC-12, SEC-13, SEC-14, SEC-15 — the upload surface.
 *
 * The controls (SECURITY §6.2, §6.3, §6.4): a client filename is a display
 * string and never becomes a path; a declared size is a cap on the stream, not a
 * promise; a declared digest is checked against the bytes; a codec outside the
 * allow-list never becomes a track.
 */
import { randomUUID } from 'node:crypto';
import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { fixture } from '@berrydisco/test-utils';
import { call, createHarness, login, type Harness } from '../helpers.js';
import { captureLogs, walk } from './support.js';

interface ErrorBody {
  error: { code: string; details?: Record<string, unknown>; message: string };
}

interface UploadInit {
  uploadId: string;
  chunkSizeBytes: number;
  alreadyExists: boolean;
  existingTrackId: string | null;
}

let h: Harness;
let token: string;

async function initUpload(
  name: string,
  sizeBytes: number,
  sha256?: string,
): Promise<{ status: number; body: UploadInit & ErrorBody; text: string }> {
  return call<UploadInit & ErrorBody>(h.baseUrl, 'POST', '/uploads', {
    token,
    headers: { 'idempotency-key': randomUUID() },
    body: { filename: name, sizeBytes, ...(sha256 ? { sha256 } : {}) },
  });
}

async function putChunk(
  uploadId: string,
  index: number,
  bytes: Buffer,
  total: number,
  start: number,
): Promise<{ status: number; body: ErrorBody; text: string }> {
  return call<ErrorBody>(h.baseUrl, 'PUT', `/uploads/${uploadId}/chunks/${index}`, {
    token,
    rawBody: bytes,
    headers: {
      'content-type': 'application/octet-stream',
      'content-range': `bytes ${start}-${start + bytes.length - 1}/${total}`,
    },
  });
}

async function completeUpload(uploadId: string, body: Record<string, unknown>) {
  return call<ErrorBody & { status?: string }>(h.baseUrl, 'POST', `/uploads/${uploadId}/complete`, {
    token,
    headers: { 'idempotency-key': randomUUID() },
    body,
  });
}

/** Stages every chunk of `bytes` into a fresh session. */
async function stage(
  name: string,
  bytes: Buffer,
  sha256?: string,
): Promise<{ uploadId: string; sha256: string }> {
  const digest = createHash('sha256').update(bytes).digest('hex');
  const init = await initUpload(name, bytes.length, sha256);
  if (init.status !== 201) throw new Error(`init failed: ${init.text}`);
  const { uploadId, chunkSizeBytes } = init.body;
  for (let index = 0; index * chunkSizeBytes < bytes.length; index += 1) {
    const start = index * chunkSizeBytes;
    const chunk = bytes.subarray(start, Math.min(start + chunkSizeBytes, bytes.length));
    const response = await putChunk(uploadId, index, chunk, bytes.length, start);
    if (response.status !== 204) throw new Error(`chunk ${index}: ${response.text}`);
  }
  return { uploadId, sha256: digest };
}

beforeAll(async () => {
  h = await createHarness();
  token = (await login(h.baseUrl)).accessToken;
});

afterAll(async () => {
  await h.close();
});

describe('SEC-07 filenames are never paths', () => {
  const hostile = [
    '../../etc/passwd.flac',
    '..\\..\\windows\\system32\\evil.flac',
    '/etc/passwd.flac',
    'folder/track.flac',
    `${'a'.repeat(4000)}.flac`,
    '',
  ];

  it('SEC-07 rejects a filename carrying a path with 422 validation_failed', async () => {
    for (const name of hostile) {
      const response = await initUpload(name, 1024);
      expect(response.status, name).toBe(422);
      expect(response.body.error.code).toBe('validation_failed');
      expect(JSON.stringify(response.body)).not.toContain('passwd');
    }
    const rows = await h.sql<{ count: number }[]>`SELECT count(*)::int AS count FROM uploads`;
    expect(rows[0]!.count).toBe(0);
  });

  it('SEC-07 stores a hostile-but-legal name as an opaque display string and writes nothing outside DATA_DIR', async () => {
    const name = '..\u0007.\u202Epasswd\u0000.flac';
    const init = await initUpload(name, 1024);
    expect(init.status).toBe(201);
    const rows = await h.sql<{ original_filename: string }[]>`
      SELECT original_filename FROM uploads WHERE id = ${init.body.uploadId}
    `;
    const stored = rows[0]!.original_filename;
    expect(stored).not.toContain('/');
    expect(stored).not.toContain('\\');
    expect(stored).not.toMatch(/[\u0000-\u001f\u007f-\u009f\u202a-\u202e]/u);

    const files = await walk(h.config.dataDir);
    for (const file of files) {
      expect(file).not.toContain('passwd');
      expect(file.startsWith('inbox/') || file.startsWith('library/') || file.startsWith('derived/')).toBe(true);
    }
  });
});

describe('SEC-12 type detection', () => {
  it('SEC-12 rejects an extension outside the allow-list synchronously with 415', async () => {
    const response = await initUpload('archive.zip', 2048);
    expect(response.status).toBe(415);
    expect(response.body.error.code).toBe('unsupported_codec');
  });

  it('SEC-12 rejects a zip renamed to .flac at import: unsupported_codec, no track, no file', async () => {
    const zip = Buffer.concat([
      Buffer.from([0x50, 0x4b, 0x03, 0x04]),
      Buffer.alloc(2048, 0x00),
    ]);
    const staged = await stage('not-audio.flac', zip);
    const complete = await completeUpload(staged.uploadId, { sha256: staged.sha256 });
    expect(complete.status).toBe(202);

    const importId = (complete.body as unknown as { importId: string }).importId;
    const job = await waitForTerminal(importId);
    expect(job.status).toBe('failed');
    expect(job.error?.code).toBe('unsupported_codec');

    const tracks = await h.sql<{ count: number }[]>`SELECT count(*)::int AS count FROM tracks`;
    expect(tracks[0]!.count).toBe(0);
    const library = await walk(`${h.config.dataDir}/library`);
    expect(library).toEqual([]);
  });

  it('SEC-12 rejects an ALAC-in-MP4 file the allow-list names but the codec list does not', async () => {
    const bytes = await readFile(fixture('03-alac.m4a'));
    const staged = await stage('03-alac.m4a', bytes);
    const complete = await completeUpload(staged.uploadId, { sha256: staged.sha256 });
    expect(complete.status).toBe(202);
    const job = await waitForTerminal((complete.body as unknown as { importId: string }).importId);
    expect(job.status).toBe('failed');
    expect(job.error?.code).toBe('unsupported_codec');
    const tracks = await h.sql<{ count: number }[]>`SELECT count(*)::int AS count FROM tracks`;
    expect(tracks[0]!.count).toBe(0);
  });
});

describe('SEC-13 size caps', () => {
  it('SEC-13 rejects an init whose sizeBytes exceeds maxUploadBytes with 413', async () => {
    const before = await h.sql<{ count: number }[]>`SELECT count(*)::int AS count FROM uploads`;
    const response = await initUpload('huge.flac', h.config.maxUploadBytes + 1);
    expect(response.status).toBe(413);
    expect(response.body.error.code).toBe('payload_too_large');
    const after = await h.sql<{ count: number }[]>`SELECT count(*)::int AS count FROM uploads`;
    expect(after[0]!.count).toBe(before[0]!.count);
  });

  it('SEC-13 answers a POST /imports without a multipart body with a 4xx, never 500', async () => {
    // Known defect (reported, not fixed here): `request.file()` throws
    // `FST_INVALID_MULTIPART_CONTENT_TYPE`, and the error handler in
    // apps/api/src/app.ts:177-196 maps 400/404/413 only, so the request falls
    // through to `internal_error` and logs an unhandled error for a client
    // mistake (API §5: 500 means an unexpected server error).
    const response = await call<ErrorBody>(h.baseUrl, 'POST', '/imports', {
      token,
      body: { file: 'not-multipart' },
    });
    expect(
      response.status,
      'a wrong or missing Content-Type is a client error, not internal_error',
    ).toBeLessThan(500);
    expect(['invalid_request', 'unsupported_codec']).toContain(response.body.error.code);
  });

  it('SEC-13 aborts a multipart import that streams past the limit with 413', async () => {
    // Known defect (reported, not fixed here): `@fastify/multipart` is registered
    // with `limits.fileSize = maxUploadBytes` (apps/api/src/app.ts:110), so the
    // part stream is truncated at the cap before the route's own counting stream
    // (apps/api/src/routes/uploads.ts:399) can see an extra byte. The request is
    // answered 202 and a truncated file is imported instead of 413.
    const boundary = `----berrydisco${randomUUID()}`;
    const head = Buffer.from(
      `--${boundary}\r\nContent-Disposition: form-data; name="file"; filename="big.flac"\r\n` +
        'Content-Type: application/octet-stream\r\n\r\n',
    );
    const tail = Buffer.from(`\r\n--${boundary}--\r\n`);
    const body = Buffer.concat([head, Buffer.alloc(h.config.maxUploadBytes + 1024, 0x66), tail]);
    const response = await call<ErrorBody>(h.baseUrl, 'POST', '/imports', {
      token,
      rawBody: body,
      headers: { 'content-type': `multipart/form-data; boundary=${boundary}` },
    });
    expect(
      response.status,
      'an oversized multipart body must be refused with 413 payload_too_large, not accepted as a truncated file',
    ).toBe(413);
    expect(response.body.error.code).toBe('payload_too_large');

    const inbox = await walk(`${h.config.dataDir}/inbox`);
    expect(inbox.filter((file) => file.endsWith('.part'))).toEqual([]);
    const tracks = await h.sql<{ count: number }[]>`SELECT count(*)::int AS count FROM tracks`;
    expect(tracks[0]!.count).toBe(0);
  });
});

describe('SEC-14 duplicate digest', () => {
  it('SEC-14 short-circuits an init whose digest is already indexed', async () => {
    const bytes = await readFile(fixture('01-test-track.flac'));
    const sha256 = createHash('sha256').update(bytes).digest('hex');
    const first = await stage('01-test-track.flac', bytes);
    const complete = await completeUpload(first.uploadId, { sha256 });
    expect(complete.status).toBe(202);
    const job = await waitForTerminal((complete.body as unknown as { importId: string }).importId);
    expect(job.status).toBe('succeeded');

    const existing = await h.sql<{ id: string }[]>`SELECT id FROM tracks LIMIT 1`;
    const second = await initUpload('01-test-track.flac', bytes.length, sha256);
    expect(second.status).toBe(201);
    expect(second.body.alreadyExists).toBe(true);
    expect(second.body.existingTrackId).toBe(existing[0]!.id);

    const rows = await h.sql<{ count: number }[]>`SELECT count(*)::int AS count FROM tracks`;
    expect(rows[0]!.count).toBe(1);
  });

  it('SEC-14 answers 409 duplicate_track at completion when the init had no digest', async () => {
    const bytes = await readFile(fixture('01-test-track.flac'));
    const staged = await stage('no-digest-hint.flac', bytes);
    const complete = await completeUpload(staged.uploadId, {});
    expect(complete.status).toBe(409);
    expect(complete.body.error.code).toBe('duplicate_track');
    const existingTrackId = (complete.body.error.details as { existingTrackId: string })
      .existingTrackId;
    const rows = await h.sql<{ id: string }[]>`SELECT id FROM tracks`;
    expect(rows).toHaveLength(1);
    expect(rows[0]!.id).toBe(existingTrackId);
  });
});

describe('SEC-15 checksum', () => {
  it('SEC-15 rejects bytes that disagree with the declared sha256 and leaves no trace', async () => {
    const bytes = await readFile(fixture('05-second-track.flac'));
    const wrong = 'a'.repeat(64);
    const staged = await stage('05-second-track.flac', bytes, wrong);
    const complete = await completeUpload(staged.uploadId, { sha256: wrong });
    expect(complete.status).toBe(422);
    expect(complete.body.error.code).toBe('validation_failed');
    expect((complete.body.error.details as { reason: string }).reason).toBe('checksum_mismatch');

    const rows = await h.sql<{ status: string }[]>`
      SELECT status FROM uploads WHERE id = ${staged.uploadId}
    `;
    expect(rows[0]!.status).toBe('cancelled');
    const jobs = await h.sql<{ count: number }[]>`
      SELECT count(*)::int AS count FROM import_jobs WHERE upload_id = ${staged.uploadId}
    `;
    expect(jobs[0]!.count).toBe(0);
    // 05-second-track.flac is unique in the library, so a row with its digest can
    // only have come from this rejected upload.
    const tracks = await h.sql<{ count: number }[]>`
      SELECT count(*)::int AS count FROM tracks WHERE sha256 = ${staged.sha256}
    `;
    expect(tracks[0]!.count).toBe(0);
    const staged_files = await walk(h.config.dataDir);
    expect(staged_files.filter((file) => file.startsWith('inbox/'))).toEqual([]);
  });
});

describe('chunk protocol', () => {
  it('rejects a chunk index outside the session with 400 invalid_request', async () => {
    const init = await initUpload('small.flac', 1024);
    expect(init.status).toBe(201);
    const { uploadId } = init.body;
    for (const index of ['1', '99', '-1', 'abc']) {
      const response = await call<ErrorBody>(h.baseUrl, 'PUT', `/uploads/${uploadId}/chunks/${index}`, {
        token,
        rawBody: Buffer.from('abcdefgh'),
        headers: {
          'content-type': 'application/octet-stream',
          'content-range': 'bytes 0-7/1024',
        },
      });
      expect(response.status, index).toBe(400);
      expect(response.body.error.code).toBe('invalid_request');
    }
  });

  it('rejects a chunk body that is not application/octet-stream', async () => {
    const init = await initUpload('small.flac', 1024);
    const { uploadId } = init.body;
    const response = await call<ErrorBody>(h.baseUrl, 'PUT', `/uploads/${uploadId}/chunks/0`, {
      token,
      body: { not: 'bytes' },
      headers: { 'content-range': 'bytes 0-15/1024' },
    });
    expect(response.status).toBe(400);
    expect(response.body.error.code).toBe('invalid_request');
  });

  it('rejects a chunk with a mismatched Content-Range without storing bytes', async () => {
    const init = await initUpload('small.flac', 1024);
    const { uploadId } = init.body;
    const response = await call<ErrorBody>(h.baseUrl, 'PUT', `/uploads/${uploadId}/chunks/0`, {
      token,
      rawBody: Buffer.alloc(512, 1),
      headers: {
        'content-type': 'application/octet-stream',
        'content-range': 'bytes 0-1023/1024',
      },
    });
    expect(response.status).toBe(400);
    expect((response.body.error.details as { reason: string }).reason).toBe(
      'content_range_length_mismatch',
    );
    const chunks = await h.sql<{ count: number }[]>`
      SELECT count(*)::int AS count FROM upload_chunks WHERE upload_id = ${uploadId}
    `;
    expect(chunks[0]!.count).toBe(0);
  });
});

async function waitForTerminal(
  importId: string,
): Promise<{ status: string; error: { code: string } | null }> {
  const deadline = Date.now() + 20_000;
  while (Date.now() < deadline) {
    const response = await call<{ status: string; error: { code: string } | null }>(
      h.baseUrl,
      'GET',
      `/imports/${importId}`,
      { token },
    );
    if (['succeeded', 'partial', 'failed'].includes(response.body.status)) return response.body;
    await new Promise((resolve) => setTimeout(resolve, 50));
  }
  throw new Error('import did not finish in time');
}

/**
 * SEC-13 boundary regression (F2).
 *
 * `@fastify/multipart` truncates a part at `limits.fileSize`. While that limit
 * equalled `maxUploadBytes`, the route's counting stream never saw the overflow
 * byte: an oversized upload was stored short, a row claimed it, and the client
 * got `202`. The limit now carries one byte of headroom so the route decides,
 * and the cap is exact rather than approximate.
 *
 * Its own harness, because a small cap is what makes the boundary testable and
 * because `createHarness()` resets the database: it is declared last so it
 * cannot invalidate the sessions the cases above rely on.
 */
describe('SEC-13 the cap is exact', () => {
  const cap = 4096;
  let small: Harness;
  let smallToken: string;
  let logs: ReturnType<typeof captureLogs>;

  beforeAll(async () => {
    logs = captureLogs();
    small = await createHarness({ maxUploadBytes: cap, logLevel: 'error', logStream: logs.stream });
    smallToken = (await login(small.baseUrl)).accessToken;
  });

  afterAll(async () => {
    await small.close();
  });

  function multipartPart(filename: string, size: number): { body: Buffer; contentType: string } {
    const boundary = `----berrydisco${randomUUID()}`;
    const head = Buffer.from(
      `--${boundary}\r\nContent-Disposition: form-data; name="file"; filename="${filename}"\r\n` +
        'Content-Type: application/octet-stream\r\n\r\n',
    );
    const tail = Buffer.from(`\r\n--${boundary}--\r\n`);
    return {
      body: Buffer.concat([head, Buffer.alloc(size, 0x66), tail]),
      contentType: `multipart/form-data; boundary=${boundary}`,
    };
  }

  it('SEC-13 refuses a part one byte over the cap, stores nothing and leaves no session', async () => {
    const { body, contentType } = multipartPart('over.flac', cap + 1);
    const response = await call<ErrorBody>(small.baseUrl, 'POST', '/imports', {
      token: smallToken,
      rawBody: body,
      headers: { 'content-type': contentType },
    });
    expect(response.status).toBe(413);
    expect(response.body.error.code).toBe('payload_too_large');
    expect((response.body.error.details as { maxUploadBytes: number }).maxUploadBytes).toBe(cap);

    // Zero bytes written anywhere under DATA_DIR, no upload row, no import job.
    expect(await walk(small.config.dataDir)).toEqual([]);
    const uploads = await small.sql<{ count: number }[]>`SELECT count(*)::int AS count FROM uploads`;
    expect(uploads[0]!.count).toBe(0);
    const jobs = await small.sql<{ count: number }[]>`SELECT count(*)::int AS count FROM import_jobs`;
    expect(jobs[0]!.count).toBe(0);
  });

  it('SEC-13 still accepts a part exactly at the cap', async () => {
    const { body, contentType } = multipartPart('exact.flac', cap);
    const response = await call<{ importId: string; uploadId: string | null } & ErrorBody>(
      small.baseUrl,
      'POST',
      '/imports',
      { token: smallToken, rawBody: body, headers: { 'content-type': contentType } },
    );
    expect(response.status).toBe(202);
    expect(response.body.importId).toBeTruthy();
    const rows = await small.sql<{ declared_size: string }[]>`
      SELECT declared_size FROM uploads WHERE id = ${response.body.uploadId}
    `;
    expect(rows).toHaveLength(1);
    // The route counted every byte of the part, not a truncated prefix.
    expect(Number(rows[0]!.declared_size)).toBe(cap);
  });

  it('SEC-13 answers a non-multipart POST /imports with 400 invalid_request and logs no server fault', async () => {
    const offset = logs.text().length;
    const response = await call<ErrorBody>(small.baseUrl, 'POST', '/imports', {
      token: smallToken,
      body: { file: 'not-multipart' },
    });
    expect(response.status).toBe(400);
    expect(response.body.error.code).toBe('invalid_request');
    expect((response.body.error.details as { reason: string }).reason).toBe('multipart_required');
    await logs.flush();
    const appended = logs.text().slice(offset);
    expect(appended).not.toContain('unhandled request error');
    expect(appended).not.toContain('internal_error');
  });
});
