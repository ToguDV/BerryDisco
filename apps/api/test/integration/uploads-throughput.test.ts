import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { call, createHarness, login, uploadFixture, type Harness } from '../helpers.js';

/**
 * The regression behind the "too many attempts" spam.
 *
 * With one bucket for every authenticated request (600/min), a folder import
 * drained it with chunk `PUT`s and import polls, so the *reads the interface
 * needs to repaint* were answered 429 and the upload UI showed one failure per
 * file. The live log of that session had 282 429s, 130 of them from that shared
 * bucket and 56 of them on `GET /imports/{id}` alone.
 *
 * Transfer traffic now carries its own per-session budget (SECURITY §5.3), so
 * more than the read window's worth of transfers inside a minute must not
 * produce a single 429.
 */
describe('transfer traffic does not drain the read window', () => {
  let h: Harness;
  let token: string;
  let uploadId: string;
  let importId: string;
  const CHUNK = 1024;
  const CHUNK_PUTS = 700;
  // Just under the per-job budget: the point is that neither of these two
  // streams drains the *shared read* window, which they did before the fix.
  const IMPORT_POLLS = 560;

  beforeAll(async () => {
    h = await createHarness({ maxUploadBytes: 32 * 1024 * 1024 });
    token = (await login(h.baseUrl)).accessToken;

    const init = await call<{ uploadId: string; chunkSizeBytes: number }>(
      h.baseUrl,
      'POST',
      '/uploads',
      {
        token,
        headers: { 'idempotency-key': randomUUID() },
        body: { filename: 'small.flac', sizeBytes: CHUNK },
      },
    );
    expect(init.status).toBe(201);
    uploadId = init.body.uploadId;

    const job = await uploadFixture(h.baseUrl, token, '01-test-track.flac');
    importId = job.importId;
  });

  afterAll(async () => {
    await h.close();
  });

  it(`accepts ${CHUNK_PUTS} chunk PUTs on one session without a 429`, async () => {
    const bytes = Buffer.alloc(CHUNK, 7);
    let limitedAt = -1;
    for (let index = 0; index < CHUNK_PUTS; index += 1) {
      const response = await call(h.baseUrl, 'PUT', `/uploads/${uploadId}/chunks/0`, {
        token,
        rawBody: bytes,
        headers: {
          'content-type': 'application/octet-stream',
          'content-range': `bytes 0-${CHUNK - 1}/${CHUNK}`,
        },
      });
      // Repeating a stored index with identical bytes is a documented no-op
      // (`API.md` §7.1), which is exactly what makes it a legal burst here.
      if (response.status === 429) {
        limitedAt = index + 1;
        break;
      }
      expect(response.status).toBe(204);
    }
    expect(limitedAt).toBe(-1);
  }, 120_000);

  it(`accepts ${IMPORT_POLLS} import polls without a 429`, async () => {
    let limitedAt = -1;
    for (let index = 0; index < IMPORT_POLLS; index += 1) {
      const response = await call(h.baseUrl, 'GET', `/imports/${importId}`, { token });
      if (response.status === 429) {
        limitedAt = index + 1;
        break;
      }
      expect(response.status).toBe(200);
    }
    expect(limitedAt).toBe(-1);
  }, 120_000);

});

describe('ordinary reads keep their own window', () => {
  let h: Harness;
  let token: string;

  beforeAll(async () => {
    h = await createHarness();
    token = (await login(h.baseUrl)).accessToken;
  });

  afterAll(async () => {
    await h.close();
  });

  it('still rate-limits the 601st browse request of the minute', async () => {
    // The scope change is narrow: browse traffic keeps the shared budget, so the
    // fix cannot be "delete the limiter" in disguise.
    let limitedAt = -1;
    for (let index = 1; index <= 601; index += 1) {
      const response = await call(h.baseUrl, 'GET', '/tracks', { token });
      if (response.status === 429) {
        limitedAt = index;
        break;
      }
      expect([200, 304]).toContain(response.status);
    }
    expect(limitedAt).toBe(601);
  }, 120_000);
});
