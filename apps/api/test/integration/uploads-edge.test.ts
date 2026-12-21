import { randomUUID } from 'node:crypto';
import { chmod, mkdir, readdir, readFile, rm, stat } from 'node:fs/promises';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { fixture } from '@berrydisco/test-utils';
import { createHash } from 'node:crypto';
import { call, createHarness, login, uploadFixture, waitForImport, type Harness } from '../helpers.js';

async function initAndUpload(
  h: Harness,
  token: string,
  name: string,
  options: { includeSha?: boolean } = {},
): Promise<{ uploadId: string; sha256: string; size: number; bytes: Buffer }> {
  const bytes = await readFile(fixture(name));
  const { createHash } = await import('node:crypto');
  const sha256 = createHash('sha256').update(bytes).digest('hex');
  const init = await call<{ uploadId: string; chunkSizeBytes: number }>(h.baseUrl, 'POST', '/uploads', {
    token,
    headers: { 'idempotency-key': randomUUID() },
    body: {
      filename: name,
      sizeBytes: bytes.length,
      ...(options.includeSha === false ? {} : { sha256 }),
    },
  });
  if (init.status !== 201) throw new Error(init.text);
  const uploadId = init.body.uploadId;
  const chunkSize = init.body.chunkSizeBytes;
  for (let index = 0; index * chunkSize < bytes.length; index += 1) {
    const start = index * chunkSize;
    const end = Math.min(start + chunkSize, bytes.length) - 1;
    const chunk = bytes.subarray(start, end + 1);
    const response = await call(h.baseUrl, 'PUT', `/uploads/${uploadId}/chunks/${index}`, {
      token,
      rawBody: chunk,
      headers: {
        'content-type': 'application/octet-stream',
        'content-range': `bytes ${start}-${end}/${bytes.length}`,
      },
    });
    if (response.status !== 204) throw new Error(response.text);
  }
  return { uploadId, sha256, size: bytes.length, bytes };
}

describe('upload edge cases', () => {
  let h: Harness;
  let token: string;
  beforeAll(async () => {
    h = await createHarness({ maxUploadBytes: 32 * 1024 * 1024 });
    token = (await login(h.baseUrl)).accessToken;
    await uploadFixture(h.baseUrl, token, '01-test-track.flac');
  });
  afterAll(async () => {
    await h.close();
  });

  it('returns duplicate_track at completion when init had no digest', async () => {
    const first = await h.sql<{ sha256: string }[]>`SELECT sha256 FROM tracks LIMIT 1`;
    const uploaded = await initAndUpload(h, token, '01-test-track.flac', { includeSha: false });
    const complete = await call<{
      error: { code: string; details: { existingTrackId: string } };
    }>(h.baseUrl, 'POST', `/uploads/${uploaded.uploadId}/complete`, {
      token,
      headers: { 'idempotency-key': randomUUID() },
      body: {},
    });
    expect(complete.status).toBe(409);
    expect(complete.body.error.code).toBe('duplicate_track');
    expect(complete.body.error.details.existingTrackId).toBeTruthy();
    const count = await h.sql<{ count: number }[]>`SELECT count(*)::int AS count FROM tracks`;
    expect(count[0]!.count).toBe(1);
    void first;
  });

  it('makes chunk retries idempotent and rejects different bytes without corrupting the session', async () => {
    const uploaded = await initAndUpload(h, token, '05-second-track.flac');
    const chunk = uploaded.bytes;
    const range = `bytes 0-${uploaded.size - 1}/${uploaded.size}`;
    const repeat = await call(h.baseUrl, 'PUT', `/uploads/${uploaded.uploadId}/chunks/0`, {
      token,
      rawBody: chunk,
      headers: { 'content-type': 'application/octet-stream', 'content-range': range },
    });
    expect(repeat.status).toBe(204);

    const conflict = await call(h.baseUrl, 'PUT', `/uploads/${uploaded.uploadId}/chunks/0`, {
      token,
      rawBody: Buffer.alloc(chunk.length, 1),
      headers: { 'content-type': 'application/octet-stream', 'content-range': range },
    });
    expect(conflict.status).toBe(409);
    expect((conflict.body as { error: { details: { reason: string } } }).error.details.reason).toBe(
      'chunk_mismatch',
    );

    const session = await call<{ receivedChunks: number[]; receivedBytes: number }>(
      h.baseUrl,
      'GET',
      `/uploads/${uploaded.uploadId}`,
      { token },
    );
    expect(session.body.receivedChunks).toEqual([0]);
    expect(session.body.receivedBytes).toBe(uploaded.size);

    const complete = await call<{ importId: string }>(
      h.baseUrl,
      'POST',
      `/uploads/${uploaded.uploadId}/complete`,
      {
        token,
        headers: { 'idempotency-key': randomUUID() },
        body: { sha256: uploaded.sha256 },
      },
    );
    expect(complete.status).toBe(202);
  });


  it('resumes a three-chunk WAV upload from the server-side chunk list', async () => {
    const dataBytes = 17 * 1024 * 1024;
    const wav = Buffer.alloc(44 + dataBytes);
    wav.write('RIFF', 0, 'latin1');
    wav.writeUInt32LE(36 + dataBytes, 4);
    wav.write('WAVE', 8, 'latin1');
    wav.write('fmt ', 12, 'latin1');
    wav.writeUInt32LE(16, 16);
    wav.writeUInt16LE(1, 20);
    wav.writeUInt16LE(1, 22);
    wav.writeUInt32LE(44_100, 24);
    wav.writeUInt32LE(44_100 * 2, 28);
    wav.writeUInt16LE(2, 32);
    wav.writeUInt16LE(16, 34);
    wav.write('data', 36, 'latin1');
    wav.writeUInt32LE(dataBytes, 40);
    const sha256 = createHash('sha256').update(wav).digest('hex');

    const init = await call<{ uploadId: string; chunkCount: number }>(h.baseUrl, 'POST', '/uploads', {
      token,
      headers: { 'idempotency-key': randomUUID() },
      body: { filename: 'long.wav', sizeBytes: wav.length, sha256 },
    });
    expect(init.status).toBe(201);
    expect(init.body.chunkCount).toBe(3);
    const uploadId = init.body.uploadId;
    const chunkSize = 8 * 1024 * 1024;

    for (const index of [0, 1]) {
      const start = index * chunkSize;
      const end = start + chunkSize - 1;
      const response = await call(h.baseUrl, 'PUT', `/uploads/${uploadId}/chunks/${index}`, {
        token,
        rawBody: wav.subarray(start, end + 1),
        headers: {
          'content-type': 'application/octet-stream',
          'content-range': `bytes ${start}-${end}/${wav.length}`,
        },
      });
      expect(response.status).toBe(204);
    }

    const resumed = await call<{ receivedChunks: number[]; receivedBytes: number }>(
      h.baseUrl,
      'GET',
      `/uploads/${uploadId}`,
      { token },
    );
    expect(resumed.body.receivedChunks).toEqual([0, 1]);
    expect(resumed.body.receivedBytes).toBe(chunkSize * 2);

    const start = chunkSize * 2;
    const end = wav.length - 1;
    const last = await call(h.baseUrl, 'PUT', `/uploads/${uploadId}/chunks/2`, {
      token,
      rawBody: wav.subarray(start, end + 1),
      headers: {
        'content-type': 'application/octet-stream',
        'content-range': `bytes ${start}-${end}/${wav.length}`,
      },
    });
    expect(last.status).toBe(204);

    const complete = await call<{ importId: string }>(
      h.baseUrl,
      'POST',
      `/uploads/${uploadId}/complete`,
      {
        token,
        headers: { 'idempotency-key': randomUUID() },
        body: { sha256 },
      },
    );
    expect(complete.status).toBe(202);
    const job = await waitForImport(h.baseUrl, token, complete.body.importId);
    expect(['succeeded', 'partial']).toContain(job.status);
    const tracks = await h.sql<{ count: number }[]>`
      SELECT count(*)::int AS count FROM tracks WHERE container = 'wav'
    `;
    expect(tracks[0]!.count).toBe(1);
  });

  it('reports readiness and caches stats with a stable ETag', async () => {
    const anonymous = await call(h.baseUrl, 'GET', '/health/ready');
    expect(anonymous.status).toBe(401);

    const ready = await call<{ status: string; checks: Record<string, unknown> }>(
      h.baseUrl,
      'GET',
      '/health/ready',
      { token },
    );
    expect(ready.status).toBe(200);
    expect(ready.body.status).toBe('ready');
    expect(ready.body.checks.database).toBeTruthy();

    const first = await call(h.baseUrl, 'GET', '/server/stats', { token });
    const etag = first.headers.get('etag')!;
    expect(etag).toBeTruthy();
    const second = await call(h.baseUrl, 'GET', '/server/stats', {
      token,
      headers: { 'if-none-match': etag },
    });
    expect(second.status).toBe(304);
  });

  it('deletes the file only when deleteFiles=true', async () => {
    const tracks = await call<{ items: Array<{ id: string; title: string }> }>(
      h.baseUrl,
      'GET',
      '/tracks',
      { token },
    );
    const track = tracks.body.items[0]!;
    const row = await h.sql<{ file_path: string }[]>`
      SELECT file_path FROM tracks WHERE id = ${track.id}
    `;
    const absolute = `${h.dataDir}/library/${row[0]!.file_path}`;
    await stat(absolute);
    const deleted = await call(h.baseUrl, 'DELETE', `/tracks/${track.id}?deleteFiles=true`, {
      token,
    });
    expect(deleted.status).toBe(204);
    await expect(stat(absolute)).rejects.toMatchObject({ code: 'ENOENT' });
  });

  it('supports suffix ranges and treats multi-range as a full response', async () => {
    const tracks = await call<{ items: Array<{ id: string }> }>(h.baseUrl, 'GET', '/tracks', {
      token,
    });
    const trackId = tracks.body.items[0]!.id;
    const suffix = await fetch(`${h.baseUrl}/tracks/${trackId}/stream`, {
      headers: { authorization: `Bearer ${token}`, range: 'bytes=-256' },
    });
    expect(suffix.status).toBe(206);
    expect((await suffix.arrayBuffer()).byteLength).toBe(256);

    const multi = await fetch(`${h.baseUrl}/tracks/${trackId}/stream`, {
      headers: { authorization: `Bearer ${token}`, range: 'bytes=0-9,20-29' },
    });
    expect(multi.status).toBe(200);
    const size = multi.headers.get('content-length');
    expect(Number(size)).toBeGreaterThan(10);
  });
});

interface ErrorEnvelope {
  error: { code: string; details?: Record<string, unknown> };
}

/**
 * Audit 2026-12-20: PERSIST-A1 (chunk row committed before its file exists),
 * PERSIST-A2 (completion, import job and enqueue not one unit) and ARCH-B3 (an
 * expired or cancelled session answered 200/409 instead of the documented 404).
 */
describe('upload durability and session lifecycle', () => {
  let h: Harness;
  let token: string;
  /** `import.upload` sends made through the app's enqueue since the last reset. */
  let importEnqueues = 0;
  let failNextImportEnqueue = false;

  beforeAll(async () => {
    h = await createHarness({
      maxUploadBytes: 32 * 1024 * 1024,
      wrapEnqueue: (base) => async (queue, data, options) => {
        if (queue === 'import.upload') {
          importEnqueues += 1;
          if (failNextImportEnqueue) {
            failNextImportEnqueue = false;
            throw new Error('pg-boss unavailable');
          }
        }
        return base(queue, data, options);
      },
    });
    token = (await login(h.baseUrl)).accessToken;
  });

  afterAll(async () => {
    await h.close();
  });

  function chunkHeaders(start: number, end: number, total: number): Record<string, string> {
    return {
      'content-type': 'application/octet-stream',
      'content-range': `bytes ${start}-${end}/${total}`,
    };
  }

  it('PERSIST-A1 commits no chunk row and no received bytes when the chunk file cannot be written', async () => {
    const bytes = await readFile(fixture('02-mp3-track.mp3'));
    const sha256 = createHash('sha256').update(bytes).digest('hex');
    const init = await call<{ uploadId: string }>(h.baseUrl, 'POST', '/uploads', {
      token,
      headers: { 'idempotency-key': randomUUID() },
      body: { filename: '02-mp3-track.mp3', sizeBytes: bytes.length, sha256 },
    });
    expect(init.status).toBe(201);
    const uploadId = init.body.uploadId;

    // A read-only session directory makes the chunk write fail the way a full or
    // unwritable disk does. The row and the byte counter used to be committed
    // first, so the session then reported a chunk that was not on disk.
    const dir = join(h.config.dataDir, 'inbox', uploadId);
    await mkdir(dir, { recursive: true, mode: 0o750 });
    await chmod(dir, 0o500);
    let failed: Awaited<ReturnType<typeof call>>;
    try {
      failed = await call(h.baseUrl, 'PUT', `/uploads/${uploadId}/chunks/0`, {
        token,
        rawBody: bytes,
        headers: chunkHeaders(0, bytes.length - 1, bytes.length),
      });
    } finally {
      await chmod(dir, 0o750);
    }
    expect(failed.status).toBeGreaterThanOrEqual(500);

    const chunks = await h.sql<{ count: number }[]>`
      SELECT count(*)::int AS count FROM upload_chunks WHERE upload_id = ${uploadId} AND idx = 0
    `;
    expect(chunks[0]!.count).toBe(0);
    const upload = await h.sql<{ bytes_received: string | number; status: string }[]>`
      SELECT bytes_received, status FROM uploads WHERE id = ${uploadId}
    `;
    expect(Number(upload[0]!.bytes_received)).toBe(0);
    expect(upload[0]!.status).toBe('open');
    const session = await call<{ receivedChunks: number[]; receivedBytes: number }>(
      h.baseUrl,
      'GET',
      `/uploads/${uploadId}`,
      { token },
    );
    expect(session.status).toBe(200);
    expect(session.body.receivedChunks).toEqual([]);
    expect(session.body.receivedBytes).toBe(0);
    expect(await readdir(dir)).toEqual([]);

    // Once the directory is writable again the same chunk is stored.
    const retry = await call(h.baseUrl, 'PUT', `/uploads/${uploadId}/chunks/0`, {
      token,
      rawBody: bytes,
      headers: chunkHeaders(0, bytes.length - 1, bytes.length),
    });
    expect(retry.status).toBe(204);
    const stored = await h.sql<{ count: number }[]>`
      SELECT count(*)::int AS count FROM upload_chunks WHERE upload_id = ${uploadId} AND idx = 0
    `;
    expect(stored[0]!.count).toBe(1);
  });

  it('PERSIST-A1 repairs a chunk whose file went missing when the index is sent again', async () => {
    const uploaded = await initAndUpload(h, token, '05-second-track.flac');
    const target = join(h.config.dataDir, 'inbox', uploaded.uploadId, '0.part');
    await rm(target);

    const repair = await call(h.baseUrl, 'PUT', `/uploads/${uploaded.uploadId}/chunks/0`, {
      token,
      rawBody: uploaded.bytes,
      headers: chunkHeaders(0, uploaded.size - 1, uploaded.size),
    });
    expect(repair.status).toBe(204);
    await expect(stat(target)).resolves.toBeTruthy();

    const complete = await call<{ importId: string }>(
      h.baseUrl,
      'POST',
      `/uploads/${uploaded.uploadId}/complete`,
      {
        token,
        headers: { 'idempotency-key': randomUUID() },
        body: { sha256: uploaded.sha256 },
      },
    );
    expect(complete.status).toBe(202);
    const job = await waitForImport(h.baseUrl, token, complete.body.importId);
    expect(['succeeded', 'partial']).toContain(job.status);
  });

  it('PERSIST-A2 leaves no queued import job and reopens the session when import.upload cannot be enqueued', async () => {
    const uploaded = await initAndUpload(h, token, '01-test-track.flac');
    importEnqueues = 0;
    failNextImportEnqueue = true;
    const key = randomUUID();
    const failed = await call<ErrorEnvelope>(
      h.baseUrl,
      'POST',
      `/uploads/${uploaded.uploadId}/complete`,
      { token, headers: { 'idempotency-key': key }, body: { sha256: uploaded.sha256 } },
    );
    expect(failed.status).toBe(500);
    expect(failed.body.error.code).toBe('internal_error');
    expect(importEnqueues).toBe(1);

    const upload = await h.sql<{ status: string }[]>`
      SELECT status FROM uploads WHERE id = ${uploaded.uploadId}
    `;
    expect(upload[0]!.status).toBe('open');
    const queued = await h.sql<{ count: number }[]>`
      SELECT count(*)::int AS count FROM import_jobs
      WHERE upload_id = ${uploaded.uploadId} AND status = 'queued'
    `;
    expect(queued[0]!.count).toBe(0);
    const jobs = await h.sql<{ status: string; error_code: string | null }[]>`
      SELECT status, error_code FROM import_jobs WHERE upload_id = ${uploaded.uploadId}
    `;
    expect(jobs).toHaveLength(1);
    expect(jobs[0]!.status).toBe('failed');
    expect(jobs[0]!.error_code).toBe('internal_error');

    // The thrown handler consumed no Idempotency-Key: the same request works now.
    importEnqueues = 0;
    const retried = await call<{ importId: string }>(
      h.baseUrl,
      'POST',
      `/uploads/${uploaded.uploadId}/complete`,
      { token, headers: { 'idempotency-key': key }, body: { sha256: uploaded.sha256 } },
    );
    expect(retried.status).toBe(202);
    expect(retried.headers.get('idempotent-replay')).toBeNull();
    expect(importEnqueues).toBe(1);
    await waitForImport(h.baseUrl, token, retried.body.importId);

    const live = await h.sql<{ count: number }[]>`
      SELECT count(*)::int AS count FROM import_jobs
      WHERE upload_id = ${uploaded.uploadId} AND status <> 'failed'
    `;
    expect(live[0]!.count).toBe(1);
    const stillQueued = await h.sql<{ count: number }[]>`
      SELECT count(*)::int AS count FROM import_jobs
      WHERE upload_id = ${uploaded.uploadId} AND status IN ('queued', 'running')
    `;
    expect(stillQueued[0]!.count).toBe(0);
  });

  it('ARCH-B3 answers 404 for a cancelled session on GET, chunk PUT and complete', async () => {
    const bytes = await readFile(fixture('06-aac-faststart.m4a'));
    const init = await call<{ uploadId: string }>(h.baseUrl, 'POST', '/uploads', {
      token,
      headers: { 'idempotency-key': randomUUID() },
      body: { filename: '06-aac-faststart.m4a', sizeBytes: bytes.length },
    });
    expect(init.status).toBe(201);
    const uploadId = init.body.uploadId;

    const cancel = await call(h.baseUrl, 'DELETE', `/uploads/${uploadId}`, { token });
    expect(cancel.status).toBe(204);

    const get = await call<ErrorEnvelope>(h.baseUrl, 'GET', `/uploads/${uploadId}`, { token });
    expect(get.status).toBe(404);
    expect(get.body.error.code).toBe('not_found');
    expect(get.body.error.details?.reason).toBe('upload_cancelled');

    const chunk = await call<ErrorEnvelope>(h.baseUrl, 'PUT', `/uploads/${uploadId}/chunks/0`, {
      token,
      rawBody: bytes,
      headers: chunkHeaders(0, bytes.length - 1, bytes.length),
    });
    expect(chunk.status).toBe(404);
    expect(chunk.body.error.code).toBe('not_found');

    const complete = await call<ErrorEnvelope>(
      h.baseUrl,
      'POST',
      `/uploads/${uploadId}/complete`,
      { token, headers: { 'idempotency-key': randomUUID() }, body: {} },
    );
    expect(complete.status).toBe(404);
    expect(complete.body.error.code).toBe('not_found');

    // Cancelling is still the documented idempotent 204 (`openapi.yaml` cancelUpload).
    const again = await call(h.baseUrl, 'DELETE', `/uploads/${uploadId}`, { token });
    expect(again.status).toBe(204);
  });

  it('ARCH-B3 answers 404 on every request after a session expires', async () => {
    const bytes = await readFile(fixture('04-untagged.mp3'));
    const init = await call<{ uploadId: string }>(h.baseUrl, 'POST', '/uploads', {
      token,
      headers: { 'idempotency-key': randomUUID() },
      body: { filename: '04-untagged.mp3', sizeBytes: bytes.length },
    });
    expect(init.status).toBe(201);
    const uploadId = init.body.uploadId;
    await h.sql`UPDATE uploads SET expires_at = now() - interval '1 hour' WHERE id = ${uploadId}`;

    const first = await call<ErrorEnvelope>(h.baseUrl, 'GET', `/uploads/${uploadId}`, { token });
    expect(first.status).toBe(404);
    expect(first.body.error.details?.reason).toBe('upload_expired');

    // The first request flips the row to `expired`; the next ones must stay 404
    // instead of answering 200 with `status: 'expired'` or 409 upload_not_open.
    const second = await call<ErrorEnvelope>(h.baseUrl, 'GET', `/uploads/${uploadId}`, { token });
    expect(second.status).toBe(404);
    expect(second.body.error.code).toBe('not_found');
    expect(second.body.error.details?.reason).toBe('upload_expired');

    const chunk = await call<ErrorEnvelope>(h.baseUrl, 'PUT', `/uploads/${uploadId}/chunks/0`, {
      token,
      rawBody: bytes,
      headers: chunkHeaders(0, bytes.length - 1, bytes.length),
    });
    expect(chunk.status).toBe(404);
    expect(chunk.body.error.code).toBe('not_found');

    const complete = await call<ErrorEnvelope>(
      h.baseUrl,
      'POST',
      `/uploads/${uploadId}/complete`,
      { token, headers: { 'idempotency-key': randomUUID() }, body: {} },
    );
    expect(complete.status).toBe(404);
    expect(complete.body.error.code).toBe('not_found');
  });
});
