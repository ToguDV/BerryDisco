/**
 * M4 transcode cache, end to end (ADR-0021, ROADMAP M4 exit criterion 3).
 *
 * With `TRANSCODE_ENABLED=true` the server accepts WMA at import, the worker produces
 * `derived/transcode/{sha256}/aac-160.m4a`, and `GET /tracks/{id}/stream` answers with the
 * derivative (`audio/mp4`) while `/download` keeps returning the original. The second play is a
 * cache hit: no ffmpeg invocation, asserted through the harness counter.
 *
 * One WMA fixture is uploaded once for the whole file: `tracks.sha256` is unique, so a second
 * upload of the same bytes is `duplicate_track`, not a second track. The destructive case (cache
 * deleted) runs last.
 */
import { readFile, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { fixture } from '@berrydisco/test-utils';
import { call, createHarness, login, uploadFixture, waitForImport, type Harness } from '../helpers.js';

let h: Harness;
let token: string;
let trackId: string;
let trackSha: string;
let cachePath: string;

beforeAll(async () => {
  h = await createHarness({ transcodeEnabled: true });
  token = (await login(h.baseUrl)).accessToken;
  const uploaded = await uploadFixture(h.baseUrl, token, '07-wma-track.wma');
  const job = await waitForImport(h.baseUrl, token, uploaded.importId);
  expect(['succeeded', 'partial']).toContain(job.status);
  expect(job.trackId).not.toBeNull();
  trackId = job.trackId!;
  trackSha = uploaded.sha256;
  cachePath = join(h.config.dataDir, 'derived', 'transcode', trackSha, 'aac-160.m4a');
  await h.awaitJobs();
});

afterAll(async () => {
  await h.close();
});

describe('media.derivative produced by the import', () => {
  it('writes transcode/{sha256}/aac-160.m4a exactly once, with a real MP4 payload', async () => {
    expect(h.ffmpegRuns()).toBe(1);
    const bytes = await readFile(cachePath);
    expect(bytes.length).toBeGreaterThan(0);
    expect(bytes.subarray(4, 8).toString('latin1')).toBe('ftyp');
  });

  it('advertises transcode.cache, the M4 codecs and the feature flag', async () => {
    const info = await call<{
      capabilities: string[];
      features: { transcodeCache: boolean };
      limits: { allowedCodecs: string[] };
    }>(h.baseUrl, 'GET', '/server/info', { token });
    expect(info.status).toBe(200);
    expect(info.body.capabilities).toContain('transcode.cache');
    expect(info.body.features.transcodeCache).toBe(true);
    for (const extension of ['wma', 'ape', 'dsf']) {
      expect(info.body.limits.allowedCodecs).toContain(extension);
    }
  });

  it('serves the derivative to /stream and the original to /download', async () => {
    const derivative = await fetch(`${h.baseUrl}/tracks/${trackId}/stream`, {
      headers: { authorization: `Bearer ${token}` },
    });
    expect(derivative.status).toBe(200);
    expect(derivative.headers.get('x-berry-audio-source')).toBe('derivative');
    expect(derivative.headers.get('x-berry-transcode-profile')).toBe('aac-160');
    expect(derivative.headers.get('content-type')).toBe('audio/mp4');
    const derivativeBytes = Buffer.from(await derivative.arrayBuffer());
    expect(derivativeBytes.equals(await readFile(cachePath))).toBe(true);

    const download = await fetch(`${h.baseUrl}/tracks/${trackId}/download`, {
      headers: { authorization: `Bearer ${token}` },
    });
    expect(download.status).toBe(200);
    expect(download.headers.get('x-berry-audio-source')).toBe('original');
    expect(download.headers.get('content-type')).toBe('audio/x-ms-wma');
    expect(
      Buffer.from(await download.arrayBuffer()).equals(await readFile(fixture('07-wma-track.wma'))),
    ).toBe(true);
  });

  it('answers a Range request against the derivative size, not the original', async () => {
    const derivativeSize = (await readFile(cachePath)).length;
    const response = await fetch(`${h.baseUrl}/tracks/${trackId}/stream`, {
      headers: { authorization: `Bearer ${token}`, range: 'bytes=0-15' },
    });
    expect(response.status).toBe(206);
    expect(response.headers.get('content-range')).toBe(`bytes 0-15/${derivativeSize}`);
    expect(Buffer.from(await response.arrayBuffer()).length).toBe(16);
  });

  it('does not invoke ffmpeg for the second play', async () => {
    const before = h.ffmpegRuns();
    for (let index = 0; index < 2; index += 1) {
      const response = await fetch(`${h.baseUrl}/tracks/${trackId}/stream`, {
        headers: { authorization: `Bearer ${token}` },
      });
      expect(response.headers.get('x-berry-audio-source')).toBe('derivative');
      await response.arrayBuffer();
    }
    expect(h.ffmpegRuns()).toBe(before);
  });

  it('serves the original and enqueues the job when the derivative is missing', async () => {
    await rm(cachePath, { force: true });
    const before = h.ffmpegRuns();

    const first = await fetch(`${h.baseUrl}/tracks/${trackId}/stream`, {
      headers: { authorization: `Bearer ${token}` },
    });
    expect(first.status).toBe(200);
    expect(first.headers.get('x-berry-audio-source')).toBe('original');
    expect(first.headers.get('content-type')).toBe('audio/x-ms-wma');
    expect(
      Buffer.from(await first.arrayBuffer()).equals(await readFile(fixture('07-wma-track.wma'))),
    ).toBe(true);

    await h.awaitJobs();
    expect(h.ffmpegRuns()).toBe(before + 1);
    const second = await fetch(`${h.baseUrl}/tracks/${trackId}/stream`, {
      headers: { authorization: `Bearer ${token}` },
    });
    expect(second.headers.get('x-berry-audio-source')).toBe('derivative');
    await second.arrayBuffer();
  });
});

describe('AC-21 stays intact when the cache is off', () => {
  it('rejects a .wma upload with unsupported_codec and advertises no capability', async () => {
    // Runs last on purpose: `createHarness` truncates the shared test database.
    const off = await createHarness();
    try {
      const offToken = (await login(off.baseUrl)).accessToken;
      const init = await call<{ error: { code: string } }>(off.baseUrl, 'POST', '/uploads', {
        token: offToken,
        headers: { 'idempotency-key': `off-${Date.now()}` },
        body: { filename: '07-wma-track.wma', sizeBytes: 10_422 },
      });
      expect(init.status).toBe(415);
      expect(init.body.error.code).toBe('unsupported_codec');

      const info = await call<{ capabilities: string[]; features: { transcodeCache: boolean } }>(
        off.baseUrl,
        'GET',
        '/server/info',
        { token: offToken },
      );
      expect(info.body.capabilities).not.toContain('transcode.cache');
      expect(info.body.features.transcodeCache).toBe(false);
      expect(off.ffmpegRuns()).toBe(0);
    } finally {
      await off.close();
    }
  });
});
