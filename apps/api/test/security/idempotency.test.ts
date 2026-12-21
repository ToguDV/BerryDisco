/**
 * SEC-19 — `Idempotency-Key` on the two creating POSTs.
 *
 * The control (SECURITY invariant 5, API §4.2): a replay of the same key and
 * body returns the stored response with `Idempotent-Replay: true`, a different
 * body is a `409 conflict` with `details.reason:
 * idempotency_key_payload_mismatch`, and neither path may ever answer 5xx.
 */
import { randomUUID } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { fixture } from '@berrydisco/test-utils';
import { call, createHarness, login, waitForImport, type Harness } from '../helpers.js';

interface ErrorBody {
  error: { code: string; details?: Record<string, unknown> };
}

let h: Harness;
let token: string;
/** `import.upload` sends made through the app's enqueue since the last reset. */
let importEnqueues = 0;

beforeAll(async () => {
  h = await createHarness({
    wrapEnqueue: (base) => async (queue, data, options) => {
      if (queue === 'import.upload') importEnqueues += 1;
      return base(queue, data, options);
    },
  });
  token = (await login(h.baseUrl)).accessToken;
});

afterAll(async () => {
  await h.close();
});

describe('SEC-19 idempotent init', () => {
  it('SEC-19 replays the same response for the same key and body', async () => {
    const key = randomUUID();
    const body = { filename: '01-test-track.flac', sizeBytes: 4_096 };
    const first = await call<{ uploadId: string }>(h.baseUrl, 'POST', '/uploads', {
      token,
      headers: { 'idempotency-key': key },
      body,
    });
    expect(first.status).toBe(201);

    const replay = await call<{ uploadId: string }>(h.baseUrl, 'POST', '/uploads', {
      token,
      headers: { 'idempotency-key': key },
      body,
    });
    expect(replay.status).toBe(201);
    expect(replay.headers.get('idempotent-replay')).toBe('true');
    expect(replay.body.uploadId).toBe(first.body.uploadId);

    const rows = await h.sql<{ count: number }[]>`SELECT count(*)::int AS count FROM uploads`;
    expect(rows[0]!.count).toBe(1);
  });

  it('SEC-19 answers 409 idempotency_key_payload_mismatch for a different body on the same key', async () => {
    const key = randomUUID();
    const first = await call(h.baseUrl, 'POST', '/uploads', {
      token,
      headers: { 'idempotency-key': key },
      body: { filename: '01-test-track.flac', sizeBytes: 4_096 },
    });
    expect(first.status).toBe(201);

    const mismatch = await call<ErrorBody>(h.baseUrl, 'POST', '/uploads', {
      token,
      headers: { 'idempotency-key': key },
      body: { filename: '01-test-track.flac', sizeBytes: 8_192 },
    });
    expect(mismatch.status).toBe(409);
    expect(mismatch.body.error.code).toBe('conflict');
    expect((mismatch.body.error.details as { reason: string }).reason).toBe(
      'idempotency_key_payload_mismatch',
    );
    expect(mismatch.status).toBeLessThan(500);
  });

  it('SEC-19 requires a well-formed key and never answers 5xx for a bad one', async () => {
    const missing = await call<ErrorBody>(h.baseUrl, 'POST', '/uploads', {
      token,
      body: { filename: '01-test-track.flac', sizeBytes: 4_096 },
    });
    expect(missing.status).toBe(400);
    expect(missing.body.error.code).toBe('invalid_request');
    expect((missing.body.error.details as { reason: string }).reason).toBe(
      'missing_idempotency_key',
    );

    const malformed = await call<ErrorBody>(h.baseUrl, 'POST', '/uploads', {
      token,
      headers: { 'idempotency-key': 'not-a-uuid' },
      body: { filename: '01-test-track.flac', sizeBytes: 4_096 },
    });
    expect(malformed.status).toBe(400);
    expect((malformed.body.error.details as { reason: string }).reason).toBe(
      'invalid_idempotency_key',
    );
  });
});

describe('SEC-19 idempotent complete', () => {
  it('SEC-19 replays the completion without creating a second import job', async () => {
    const bytes = await readFile(fixture('05-second-track.flac'));
    const sha256 = (await import('node:crypto'))
      .createHash('sha256')
      .update(bytes)
      .digest('hex');
    const init = await call<{ uploadId: string; chunkSizeBytes: number }>(
      h.baseUrl,
      'POST',
      '/uploads',
      {
        token,
        headers: { 'idempotency-key': randomUUID() },
        body: { filename: '05-second-track.flac', sizeBytes: bytes.length, sha256 },
      },
    );
    expect(init.status).toBe(201);
    const { uploadId, chunkSizeBytes } = init.body;
    for (let index = 0; index * chunkSizeBytes < bytes.length; index += 1) {
      const start = index * chunkSizeBytes;
      const chunk = bytes.subarray(start, Math.min(start + chunkSizeBytes, bytes.length));
      const response = await call(h.baseUrl, 'PUT', `/uploads/${uploadId}/chunks/${index}`, {
        token,
        rawBody: chunk,
        headers: {
          'content-type': 'application/octet-stream',
          'content-range': `bytes ${start}-${start + chunk.length - 1}/${bytes.length}`,
        },
      });
      expect(response.status).toBe(204);
    }

    const key = randomUUID();
    const first = await call<{ importId: string }>(h.baseUrl, 'POST', `/uploads/${uploadId}/complete`, {
      token,
      headers: { 'idempotency-key': key },
      body: { sha256 },
    });
    expect(first.status).toBe(202);

    const replay = await call<{ importId: string }>(
      h.baseUrl,
      'POST',
      `/uploads/${uploadId}/complete`,
      { token,
        headers: { 'idempotency-key': key },
        body: { sha256 },
      },
    );
    expect(replay.status).toBe(202);
    expect(replay.headers.get('idempotent-replay')).toBe('true');
    expect(replay.body.importId).toBe(first.body.importId);

    const jobs = await h.sql<{ count: number }[]>`
      SELECT count(*)::int AS count FROM import_jobs WHERE upload_id = ${uploadId}
    `;
    expect(jobs[0]!.count).toBe(1);

    const mismatch = await call<ErrorBody>(h.baseUrl, 'POST', `/uploads/${uploadId}/complete`, {
      token,
      headers: { 'idempotency-key': key },
      body: {},
    });
    expect(mismatch.status).toBe(409);
    expect((mismatch.body.error.details as { reason: string }).reason).toBe(
      'idempotency_key_payload_mismatch',
    );
  });
});

/**
 * Audit 2026-12-20 PERSIST-A3. `withIdempotency` used to check the key, run the
 * handler and insert the key afterwards, so two overlapping deliveries of one
 * key both ran the handler and the loser only learned about the winner at the
 * INSERT: two `uploads` rows (one of them a silent open session for 48 h) or two
 * `import_jobs` rows and two `import.upload` jobs for one upload.
 *
 * SECURITY §1 invariant 5: replaying a request with the same `Idempotency-Key`
 * never creates a second row and never returns 5xx.
 */
describe('SEC-19 overlapping deliveries of one key', () => {
  async function staged(name: string): Promise<{ uploadId: string; sha256: string }> {
    const bytes = await readFile(fixture(name));
    const { createHash } = await import('node:crypto');
    const sha256 = createHash('sha256').update(bytes).digest('hex');
    const init = await call<{ uploadId: string; chunkSizeBytes: number }>(
      h.baseUrl,
      'POST',
      '/uploads',
      {
        token,
        headers: { 'idempotency-key': randomUUID() },
        body: { filename: name, sizeBytes: bytes.length, sha256 },
      },
    );
    expect(init.status).toBe(201);
    const { uploadId, chunkSizeBytes } = init.body;
    for (let index = 0; index * chunkSizeBytes < bytes.length; index += 1) {
      const start = index * chunkSizeBytes;
      const chunk = bytes.subarray(start, Math.min(start + chunkSizeBytes, bytes.length));
      const response = await call(h.baseUrl, 'PUT', `/uploads/${uploadId}/chunks/${index}`, {
        token,
        rawBody: chunk,
        headers: {
          'content-type': 'application/octet-stream',
          'content-range': `bytes ${start}-${start + chunk.length - 1}/${bytes.length}`,
        },
      });
      expect(response.status).toBe(204);
    }
    return { uploadId, sha256 };
  }

  it('SEC-19 overlapping same-key POST /uploads leaves one upload row', async () => {
    const before = await h.sql<{ count: number }[]>`SELECT count(*)::int AS count FROM uploads`;
    const key = randomUUID();
    const body = { filename: '01-test-track.flac', sizeBytes: 4_096 };
    const responses = await Promise.all(
      Array.from({ length: 12 }, () =>
        call<{ uploadId: string }>(h.baseUrl, 'POST', '/uploads', {
          token,
          headers: { 'idempotency-key': key },
          body,
        }),
      ),
    );
    for (const response of responses) expect(response.status).toBe(201);
    // Every delivery answers the same session, and all but the first replay it.
    expect(new Set(responses.map((response) => response.body.uploadId)).size).toBe(1);
    const replays = responses.filter(
      (response) => response.headers.get('idempotent-replay') === 'true',
    );
    expect(replays).toHaveLength(11);

    const after = await h.sql<{ count: number }[]>`SELECT count(*)::int AS count FROM uploads`;
    expect(after[0]!.count).toBe(before[0]!.count + 1);
  });

  it('SEC-19 overlapping same-key POST /uploads/{id}/complete leaves one import job and one enqueue', async () => {
    const { uploadId, sha256 } = await staged('01-test-track.flac');
    importEnqueues = 0;
    const key = randomUUID();
    const responses = await Promise.all(
      Array.from({ length: 3 }, () =>
        call<{ importId?: string }>(h.baseUrl, 'POST', `/uploads/${uploadId}/complete`, {
          token,
          headers: { 'idempotency-key': key },
          body: { sha256 },
        }),
      ),
    );
    for (const response of responses) expect(response.status).toBe(202);
    const importIds = new Set(responses.map((response) => response.body.importId));
    expect(importIds.size).toBe(1);
    expect(
      responses.filter((response) => response.headers.get('idempotent-replay') === 'true'),
    ).toHaveLength(2);
    expect(importEnqueues).toBe(1);

    const jobs = await h.sql<{ count: number }[]>`
      SELECT count(*)::int AS count FROM import_jobs WHERE upload_id = ${uploadId}
    `;
    expect(jobs[0]!.count).toBe(1);
    await waitForImport(h.baseUrl, token, [...importIds][0]!);
  });

  it('SEC-19 a handler that throws consumes no key', async () => {
    const bytes = await readFile(fixture('02-mp3-track.mp3'));
    const { createHash } = await import('node:crypto');
    const sha256 = createHash('sha256').update(bytes).digest('hex');
    const init = await call<{ uploadId: string }>(h.baseUrl, 'POST', '/uploads', {
      token,
      headers: { 'idempotency-key': randomUUID() },
      body: { filename: '02-mp3-track.mp3', sizeBytes: bytes.length, sha256 },
    });
    expect(init.status).toBe(201);
    const uploadId = init.body.uploadId;

    const key = randomUUID();
    // No chunk stored yet: the complete handler throws 400 upload_incomplete.
    const failed = await call<ErrorBody>(h.baseUrl, 'POST', `/uploads/${uploadId}/complete`, {
      token,
      headers: { 'idempotency-key': key },
      body: { sha256 },
    });
    expect(failed.status).toBe(400);
    expect(failed.body.error.details?.reason).toBe('upload_incomplete');

    const chunk = await call(h.baseUrl, 'PUT', `/uploads/${uploadId}/chunks/0`, {
      token,
      rawBody: bytes,
      headers: {
        'content-type': 'application/octet-stream',
        'content-range': `bytes 0-${bytes.length - 1}/${bytes.length}`,
      },
    });
    expect(chunk.status).toBe(204);

    // The same key runs the handler again — it was never consumed — and is not a replay.
    const retried = await call<{ importId: string }>(
      h.baseUrl,
      'POST',
      `/uploads/${uploadId}/complete`,
      { token, headers: { 'idempotency-key': key }, body: { sha256 } },
    );
    expect(retried.status).toBe(202);
    expect(retried.headers.get('idempotent-replay')).toBeNull();
    await waitForImport(h.baseUrl, token, retried.body.importId);
  });
});
