/**
 * SEC-23 — the cover decompression bomb.
 *
 * The control (SECURITY §6.5): embedded artwork is measured from its own header before a single
 * pixel is decoded, and artwork above 16 000 000 pixels (or 16 MiB compressed) is dropped rather
 * than resized. The import still succeeds: the track is indexed, `metadataConfidence` is whatever
 * the tags say, and the job reports a `cover_skipped` warning the client renders as "no cover".
 *
 * `test/fixtures/bomb-cover.flac` is a real FLAC with real tags and a *valid, decodable* 7000 x 7000
 * Adam7-interlaced PNG in its PICTURE block: 142 960 bytes of artwork that inflate to 147 MB of RGB.
 * It is decodable on purpose — an error case would prove nothing about a decoder that simply
 * refuses it. Measured on 2026-12-07 (sharp 0.34.4 / libvips), the same resize pipeline that
 * `processCover()` uses peaks at 188 MB of RSS on this cover and ~28 MB on a 4000 x 4000 one, which
 * is what the bound below is set against.
 */
import { randomUUID } from 'node:crypto';
import { createHash } from 'node:crypto';
import { readFile, readdir } from 'node:fs/promises';
import { parseFile } from 'music-metadata';
import sharp from 'sharp';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { fixture } from '@berrydisco/test-utils';
import { MAX_COVER_PIXELS } from '../../../worker/src/metadata.js';
import { call, createHarness, login, type Harness } from '../helpers.js';

interface ImportJobBody {
  status: string;
  trackId: string | null;
  warnings: { code: string; message: string }[];
  error: { code: string; message: string } | null;
}

/**
 * Upper bound on the RSS a *rejected* cover may cost.
 *
 * Rationale, not a byte-exact figure. Measured on 2026-12-07 by running this case both ways:
 *  - with the header cap: 13.2 / 13.5 / 16.8 MB peak delta over three runs (the upload buffer,
 *    the Postgres client and ordinary V8 growth, not artwork);
 *  - with both pixel checks removed (`coverRejection` and sharp's `limitInputPixels`): 195.9 /
 *    195.2 MB, i.e. the 147 MB bitmap plus libvips' working set.
 *
 * 64 MiB is ~4x the observed with-cap value, which absorbs GC and allocator noise on a loaded
 * host, and ~3x below the cap-less value, so removing either half of the control fails this case.
 * It is deliberately not tighter: the claim being asserted is "decoded nothing like 1 GB", not a
 * byte-exact figure, and a tight bound on a shared CI container would be the flaky test the suite
 * exists to avoid.
 */
const MAX_COVER_RSS_DELTA_BYTES = 64 * 1024 * 1024;

let h: Harness;
let token: string;

interface Sample {
  trackId: string;
  job: ImportJobBody;
  peakRssDelta: number;
}

/** Samples RSS in the background for as long as the import is in flight. */
function rssSampler(): { stop: () => number } {
  const baseline = process.memoryUsage().rss;
  let peak = baseline;
  const timer = setInterval(() => {
    peak = Math.max(peak, process.memoryUsage().rss);
  }, 5);
  timer.unref();
  return {
    stop: () => {
      clearInterval(timer);
      peak = Math.max(peak, process.memoryUsage().rss);
      return peak - baseline;
    },
  };
}

async function stageAndComplete(name: string, bytes: Buffer): Promise<Sample> {
  const sampler = rssSampler();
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
    const job = await call<ImportJobBody>(h.baseUrl, 'GET', `/imports/${importId}`, { token });
    if (['succeeded', 'partial'].includes(job.body.status) && job.body.trackId) {
      const peakRssDelta = sampler.stop();
      return { trackId: job.body.trackId, job: job.body, peakRssDelta };
    }
    if (job.body.status === 'failed') throw new Error(JSON.stringify(job.body.error));
    await new Promise((resolve) => setTimeout(resolve, 50));
  }
  sampler.stop();
  throw new Error('import did not finish in time');
}

beforeAll(async () => {
  h = await createHarness();
  token = (await login(h.baseUrl)).accessToken;
});

afterAll(async () => {
  await h.close();
});

describe('SEC-23 cover decompression bomb', () => {
  it('SEC-23 imports a track whose artwork is a 49 megapixel bomb, drops the artwork and keeps the RSS bounded', async () => {
    const sample = await stageAndComplete(
      'bomb-cover.flac',
      await readFile(fixture('bomb-cover.flac')),
    );

    // The import succeeded, and it succeeded with the metadata the file really has: the bomb only
    // costs the artwork.
    expect(sample.job.status).toBe('partial');
    expect(sample.job.error).toBeNull();
    expect(sample.peakRssDelta).toBeLessThan(MAX_COVER_RSS_DELTA_BYTES);
    const rows = await h.sql<
      { title: string; metadata_confidence: string; file_path: string }[]
    >`
      SELECT title, metadata_confidence, file_path
      FROM tracks WHERE id = ${sample.trackId}
    `;
    expect(rows[0]).toMatchObject({ title: 'Test Track', metadata_confidence: 'high' });
    expect(rows[0]!.file_path).toBe('Test Artist/Test Album/01 Test Track.flac');

    // The artwork is dropped, and the warning names the cap that dropped it.
    const skipped = sample.job.warnings.filter((warning) => warning.code === 'cover_skipped');
    expect(skipped).toHaveLength(1);
    expect(skipped[0]!.message).toContain(`${MAX_COVER_PIXELS / 1_000_000} megapixel`);
    expect(sample.job.warnings.map((warning) => warning.code)).not.toContain('cover_failed');

    // No placeholder file, no cover on the album: nothing was decoded into `derived/`.
    const albums = await h.sql<{ cover_sha256: string | null }[]>`
      SELECT albums.cover_sha256
      FROM albums JOIN tracks ON tracks.album_id = albums.id
      WHERE tracks.id = ${sample.trackId}
    `;
    expect(albums[0]!.cover_sha256).toBeNull();
    const derivedCovers = await readdir(`${h.workerCtx.derivedRoot}/cover`).catch(() => [] as string[]);
    expect(derivedCovers).toEqual([]);

    expect(sample.peakRssDelta).toBeLessThan(MAX_COVER_RSS_DELTA_BYTES);
  });

  it('SEC-23 still stores the cover of an ordinary 600 x 600 image', async () => {
    const sample = await stageAndComplete(
      '01-test-track.flac',
      await readFile(fixture('01-test-track.flac')),
    );
    expect(sample.job.status).toBe('succeeded');
    expect(sample.job.warnings).toEqual([]);
    const albums = await h.sql<{ cover_sha256: string | null }[]>`
      SELECT albums.cover_sha256
      FROM albums JOIN tracks ON tracks.album_id = albums.id
      WHERE tracks.id = ${sample.trackId}
    `;
    expect(albums[0]!.cover_sha256).toMatch(/^[0-9a-f]{64}$/);
    const derivedCovers = await readdir(`${h.workerCtx.derivedRoot}/cover`).catch(() => [] as string[]);
    expect(derivedCovers).toHaveLength(1);
  });

  it('SEC-23 fixture is a small file that declares an absurd bitmap', async () => {
    const metadata = await parseFile(fixture('bomb-cover.flac'), { duration: true });
    const picture = metadata.common.picture?.[0];
    expect(picture?.format).toBe('image/png');
    expect(picture!.data.length).toBeLessThan(200 * 1024);
    const geometry = await sharp(Buffer.from(picture!.data), { limitInputPixels: false }).metadata();
    expect(geometry.width).toBe(7000);
    expect(geometry.height).toBe(7000);
    // Over the cap by a factor, not by a pixel: the fixture would be a bomb under any sane value.
    expect((geometry.width ?? 0) * (geometry.height ?? 0)).toBeGreaterThan(3 * MAX_COVER_PIXELS);
  });
});
