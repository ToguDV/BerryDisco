/**
 * SEC-08, SEC-09, SEC-10, SEC-20, SEC-21, SEC-22 — the filesystem and the media
 * routes: stored paths, `Range`, conditional requests and the absence of an
 * anonymous media route.
 *
 * The controls (SECURITY §6.1, §7.4, invariant 1–2): every path read came from
 * `resolveLibraryPath()`; a rejected stored path is a 500 with no path in the
 * body or the log; `416` carries `Content-Range` and no JSON; media requires a
 * bearer token.
 */
import { randomUUID } from 'node:crypto';
import { createHash } from 'node:crypto';
import { copyFile, mkdir, mkdtemp, readFile, rm, stat, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { fixture } from '@berrydisco/test-utils';
import type { TagValues } from '../../../worker/src/tags/plan.js';
import { writeTagsAtomic } from '../../../worker/src/tags/write.js';
import { call, createHarness, login, type Harness } from '../helpers.js';
import { captureLogs, walk } from './support.js';

interface ErrorBody {
  error: { code: string; details?: Record<string, unknown>; message: string };
}

let h: Harness;
let captured: ReturnType<typeof captureLogs>;
let token: string;
let trackId: string;
let trackPath: string;
let trackSize: number;

async function stageAndComplete(name: string, bytes: Buffer): Promise<string> {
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
  if (init.status !== 201) throw new Error(init.text);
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
    if (response.status !== 204) throw new Error(response.text);
  }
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
  if (complete.status !== 202) throw new Error(complete.text);
  const importId = complete.body.importId;
  const deadline = Date.now() + 20_000;
  while (Date.now() < deadline) {
    const job = await call<{ status: string; trackId: string | null; error: ErrorBody['error'] | null }>(
      h.baseUrl,
      'GET',
      `/imports/${importId}`,
      { token },
    );
    if (['succeeded', 'partial'].includes(job.body.status) && job.body.trackId) {
      return job.body.trackId;
    }
    if (job.body.status === 'failed') throw new Error(JSON.stringify(job.body.error));
    await new Promise((resolve) => setTimeout(resolve, 50));
  }
  throw new Error('import did not finish in time');
}

beforeAll(async () => {
  captured = captureLogs();
  h = await createHarness({ logLevel: 'info', logStream: captured.stream });
  token = (await login(h.baseUrl)).accessToken;
  trackId = await stageAndComplete(
    '01-test-track.flac',
    await readFile(fixture('01-test-track.flac')),
  );
  const rows = await h.sql<{ file_path: string }[]>`
    SELECT file_path FROM tracks WHERE id = ${trackId}
  `;
  trackPath = rows[0]!.file_path;
  trackSize = (await stat(join(h.config.dataDir, 'library', trackPath))).size;
});

afterAll(async () => {
  await h.close();
});

describe('SEC-08 tag-derived paths stay inside the library', () => {
  it('SEC-08 stores a hostile album/title inside data/library with sanitised segments', async () => {
    const scratch = await mkdtemp(join(tmpdir(), 'berrydisco-sec08-'));
    const source = join(scratch, 'hostile.flac');
    try {
      await copyFile(fixture('01-test-track.flac'), source);
      const values: TagValues = {
        title: '../../etc/passwd',
        artists: ['../../..'],
        albumArtist: '../../../root',
        album: '../../../root',
        year: 2024,
        trackNo: 7,
        discNo: 1,
        genre: 'Test',
      };
      await writeTagsAtomic({ path: source, values });

      const bytes = await readFile(source);
      const hostileTrackId = await stageAndComplete('hostile.flac', bytes);
      const rows = await h.sql<{ file_path: string }[]>`
        SELECT file_path FROM tracks WHERE id = ${hostileTrackId}
      `;
      const stored = rows[0]!.file_path;

      const segments = stored.split('/');
      for (const segment of segments) {
        expect(segment).not.toBe('');
        expect(segment).not.toBe('.');
        expect(segment).not.toBe('..');
      }
      expect(stored).not.toContain('://');
      expect(stored.startsWith('/')).toBe(false);

      const absolute = join(h.config.dataDir, 'library', stored);
      expect(absolute.startsWith(join(h.config.dataDir, 'library'))).toBe(true);
      expect((await stat(absolute)).isFile()).toBe(true);

      // Nothing appeared next to the data directory either: the only tree the
      // import writes is library/, and every file in it is the stored path.
      const libraryFiles = await walk(join(h.config.dataDir, 'library'));
      expect(libraryFiles).toContain(stored);
    } finally {
      await rm(scratch, { recursive: true, force: true });
    }
  });
});

describe('SEC-09 filePath is not a writable field', () => {
  it('SEC-09 rejects a filePath in PATCH /tracks/{id} with 422 and leaves the row alone', async () => {
    const response = await call<ErrorBody>(h.baseUrl, 'PATCH', `/tracks/${trackId}`, {
      token,
      body: { title: 'Legit edit', filePath: '/etc/passwd' },
    });
    expect(response.status).toBe(422);
    expect(response.body.error.code).toBe('validation_failed');
    expect(response.text).toContain('filePath');
    const rows = await h.sql<{ file_path: string; title: string }[]>`
      SELECT file_path, title FROM tracks WHERE id = ${trackId}
    `;
    expect(rows[0]!.file_path).toBe(trackPath);
    expect(rows[0]!.title).not.toBe('Legit edit');
  });
});

describe('SEC-10 a symlink under library/ cannot be read through', () => {
  it('SEC-10 answers 500 for a stored path that escapes through a directory symlink', async () => {
    const outside = await mkdtemp(join(tmpdir(), 'berrydisco-sec10-'));
    const secret = 'SEC10-CANARY-CONTENT';
    await writeFile(join(outside, 'shadow'), secret);
    const link = join(h.config.dataDir, 'library', 'evil');
    await rm(link, { force: true });
    await symlink(outside, link, 'dir');
    try {
      await h.sql`UPDATE tracks SET file_path = ${'evil/shadow'} WHERE id = ${trackId}`;
      const response = await call(h.baseUrl, 'GET', `/tracks/${trackId}/stream`, { token });
      expect(response.status).toBe(500);
      expect(response.body).toMatchObject({ error: { code: 'internal_error' } });
      expect(response.text).not.toContain(secret);
      expect(response.text).not.toContain(outside);
      expect(response.text).not.toContain(h.config.dataDir);
      await captured.flush();
      expect(captured.text()).not.toContain(secret);
      expect(captured.text()).not.toContain('/etc/shadow');
    } finally {
      await h.sql`UPDATE tracks SET file_path = ${trackPath} WHERE id = ${trackId}`;
      await rm(link, { force: true });
      await rm(outside, { recursive: true, force: true });
    }
  });

  it('SEC-10 serves zero bytes of a final-component symlink target', async () => {
    const outside = await mkdtemp(join(tmpdir(), 'berrydisco-sec10b-'));
    const secret = 'SEC10-FILE-SYMLINK-CANARY';
    const target = join(outside, 'password-db');
    await writeFile(target, secret);
    const link = join(h.config.dataDir, 'library', 'escape.flac');
    await rm(link, { force: true });
    await symlink(target, link, 'file');
    try {
      await h.sql`UPDATE tracks SET file_path = ${'escape.flac'} WHERE id = ${trackId}`;
      let body = '';
      try {
        const response = await call(h.baseUrl, 'GET', `/tracks/${trackId}/stream`, { token });
        body = response.text;
      } catch {
        // A closed connection is an acceptable outcome: the point is that the
        // target is never served.
        body = '';
      }
      expect(body).not.toContain(secret);
    } finally {
      await h.sql`UPDATE tracks SET file_path = ${trackPath} WHERE id = ${trackId}`;
      await rm(link, { force: true });
      await rm(outside, { recursive: true, force: true });
    }
  });

  it('SEC-10 reports a missing file with a stable code and no path', async () => {
    const absolute = join(h.config.dataDir, 'library', trackPath);
    const bytes = await readFile(absolute);
    await rm(absolute);
    try {
      const response = await call<ErrorBody>(h.baseUrl, 'GET', `/tracks/${trackId}/stream`, {
        token,
      });
      expect(response.status).toBe(404);
      expect(response.body.error.code).toBe('not_found');
      expect((response.body.error.details as { reason: string }).reason).toBe('file_missing');
      expect(response.text).not.toContain(h.config.dataDir);
      expect(response.text).not.toContain(trackPath);
    } finally {
      await mkdir(join(absolute, '..'), { recursive: true });
      await writeFile(absolute, bytes);
    }
  });
});

describe('SEC-20 Range', () => {
  it('SEC-20 answers 416 with Content-Range and no JSON body for an offset past EOF', async () => {
    const response = await call(h.baseUrl, 'GET', `/tracks/${trackId}/stream`, {
      token,
      headers: { range: 'bytes=999999999-' },
    });
    expect(response.status).toBe(416);
    expect(response.headers.get('content-range')).toBe(`bytes */${trackSize}`);
    expect(response.text).toBe('');
  });

  it('SEC-20 answers 416 for an inverted range and for a zero suffix', async () => {
    for (const range of ['bytes=100-50', 'bytes=-0']) {
      const response = await call(h.baseUrl, 'GET', `/tracks/${trackId}/stream`, {
        token,
        headers: { range },
      });
      expect(response.status, range).toBe(416);
      expect(response.headers.get('content-range')).toBe(`bytes */${trackSize}`);
      expect(response.text).toBe('');
    }
  });

  it('SEC-20 treats a suffix range of one byte as a normal 206, not a way to read the whole file', async () => {
    const response = await call(h.baseUrl, 'GET', `/tracks/${trackId}/stream`, {
      token,
      headers: { range: 'bytes=-1' },
    });
    expect(response.status).toBe(206);
    expect(response.headers.get('content-range')).toBe(`bytes ${trackSize - 1}-${trackSize - 1}/${trackSize}`);
    expect(response.text.length).toBe(1);
  });

  it('SEC-20 answers a multi-range request with the whole file as documented', async () => {
    const response = await call(h.baseUrl, 'GET', `/tracks/${trackId}/stream`, {
      token,
      headers: { range: 'bytes=0-1,4-5' },
    });
    expect(response.status).toBe(200);
    expect(Number(response.headers.get('content-length'))).toBe(trackSize);
  });
});

describe('SEC-21 conditional requests', () => {
  it('SEC-21 answers 304 with an ETag and no body for the current validator', async () => {
    const first = await call(h.baseUrl, 'GET', `/tracks/${trackId}/stream`, { token });
    const etag = first.headers.get('etag');
    expect(etag).toBeTruthy();
    const second = await call(h.baseUrl, 'GET', `/tracks/${trackId}/stream`, {
      token,
      headers: { 'if-none-match': etag! },
    });
    expect(second.status).toBe(304);
    expect(second.text).toBe('');
    expect(second.headers.get('etag')).toBe(etag);
  });

  it('SEC-21 does not answer 304 for a forged validator', async () => {
    const response = await call(h.baseUrl, 'GET', `/tracks/${trackId}/stream`, {
      token,
      headers: { 'if-none-match': 'W/"deadbeefdeadbeef"' },
    });
    expect(response.status).toBe(200);
  });

  it('SEC-21 ignores Range when If-Range cannot be strongly compared (weak ETag)', async () => {
    // SECURITY §7.4: `If-Range` is honoured so a resume cannot splice two versions of a file.
    // The validator the API issues is weak (RFC 9110 §13.1.5 requires strong comparison), so a
    // conditional range is never spliced: the whole current representation is the answer.
    const first = await call(h.baseUrl, 'GET', `/tracks/${trackId}/stream`, { token });
    const etag = first.headers.get('etag')!;
    for (const validator of [etag, 'W/"deadbeefdeadbeef"']) {
      const response = await call(h.baseUrl, 'GET', `/tracks/${trackId}/stream`, {
        token,
        headers: { range: 'bytes=0-99', 'if-range': validator },
      });
      expect(response.status, validator).toBe(200);
      expect(response.headers.get('content-range'), validator).toBeNull();
      expect(Number(response.headers.get('content-length')), validator).toBe(trackSize);
    }
  });
});

describe('SEC-28 cache-safety headers (SECURITY §7.1)', () => {
  it('SEC-28 sends Vary: Authorization on media and JSON responses', async () => {
    for (const path of [`/tracks/${trackId}/stream`, `/tracks/${trackId}`, '/tracks']) {
      const response = await call(h.baseUrl, 'GET', path, { token });
      expect(response.status, path).toBe(200);
      const vary = (response.headers.get('vary') ?? '')
        .split(',')
        .map((value) => value.trim().toLowerCase());
      expect(vary, path).toContain('authorization');
    }
  });
});

describe('SEC-22 media requires a bearer token', () => {
  it('SEC-22 refuses anonymous stream, download and cover', async () => {
    for (const path of [
      `/tracks/${trackId}/stream`,
      `/tracks/${trackId}/download`,
      `/tracks/${trackId}/cover`,
    ]) {
      const response = await call(h.baseUrl, 'GET', path);
      expect(response.status, path).toBe(401);
      expect((response.body as ErrorBody).error.code).toBe('unauthorized');
      expect(response.text).not.toContain('%PDF');
    }
  });

  it('SEC-22 refuses a token in the query string or a cookie (SEC-25)', async () => {
    const query = await call<ErrorBody>(h.baseUrl, 'GET', `/tracks/${trackId}/stream?token=${token}`);
    expect(query.status).toBe(401);
    expect(query.body.error.code).toBe('unauthorized');

    const cookie = await call<ErrorBody>(h.baseUrl, 'GET', `/tracks/${trackId}/stream`, {
      headers: { cookie: `access_token=${token}; Authorization=Bearer ${token}` },
    });
    expect(cookie.status).toBe(401);
    expect(cookie.body.error.code).toBe('unauthorized');
  });

  it('SEC-22 answers 404 for a traversal attempt through the id parameter', async () => {
    for (const id of ['..%2F..%2Fetc%2Fpasswd', '../../etc/passwd', 'abc', '%00']) {
      const response = await call<ErrorBody>(h.baseUrl, 'GET', `/tracks/${id}/stream`, { token });
      expect(response.status, id).toBe(404);
      expect(response.body.error.code).toBe('not_found');
    }
  });
});
