import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { TrackLyrics } from '@berrydisco/contracts';
import type { JobEnvelope } from '@berrydisco/db';
import {
  LyricsNotFoundError,
  LyricsUnavailableError,
  type LyricsFetcher,
  type LyricsSourceTrack,
} from '@berrydisco/lyrics';
import type { EnqueueOptions } from '../../src/context.js';
import { call, createHarness, login, type Harness } from '../helpers.js';

const ARTIST_ID = '0194d3f2-5000-7000-8000-000000000011';
const PERFORMER_ID = '0194d3f2-5000-7000-8000-000000000012';
const ALBUM_ID = '0194d3f2-6000-7000-8000-000000000011';
const TRACK_ID = '0194d3f2-7000-7000-8000-000000000011';
const FALLBACK_TRACK_ID = '0194d3f2-7000-7000-8000-000000000012';
const MISSING_TRACK_ID = '0194d3f2-7000-7000-8000-0000000000ff';

const LYRICS_KEYS = ['fetchedAt', 'instrumental', 'lines', 'plain', 'source', 'synced', 'trackId'];

type FakeOutcome = 'synced' | 'plain' | 'instrumental' | 'not_found' | 'unavailable';

interface FakeLyricsState {
  outcome: FakeOutcome;
  calls: LyricsSourceTrack[];
}

function createFakeFetcher(state: FakeLyricsState): LyricsFetcher {
  return {
    async lookup(track) {
      state.calls.push(track);
      switch (state.outcome) {
        case 'not_found':
          throw new LyricsNotFoundError();
        case 'unavailable':
          throw new LyricsUnavailableError('http_error');
        case 'synced':
          return {
            source: 'lrclib',
            providerId: 19080,
            instrumental: false,
            plainLyrics: 'Is this the real life?\nIs this just fantasy?',
            syncedLyrics: '[00:00.05] Is this the real life?\n[00:06.51] Is this just fantasy?',
          };
        case 'plain':
          return {
            source: 'lyricsovh',
            providerId: null,
            instrumental: false,
            plainLyrics: 'Plain line one\nPlain line two',
            syncedLyrics: null,
          };
        case 'instrumental':
          return {
            source: 'lrclib',
            providerId: 42,
            instrumental: true,
            plainLyrics: null,
            syncedLyrics: null,
          };
      }
    },
  };
}

async function seedLibrary(h: Harness): Promise<void> {
  await h.sql`
    INSERT INTO artists (id, name, name_key, sort_name) VALUES
      (${ARTIST_ID}, 'Aphex Twin', 'aphex twin', 'Aphex Twin'),
      (${PERFORMER_ID}, 'Richard D. James', 'richard d. james', 'Richard D. James')
  `;
  await h.sql`
    INSERT INTO albums (id, album_artist_id, title, title_key, year) VALUES
      (${ALBUM_ID}, ${ARTIST_ID}, 'Selected Ambient Works 85-92', 'selected ambient works 85-92', 1992)
  `;
  await h.sql`
    INSERT INTO tracks (
      id, album_id, title, title_key, track_no, disc_no, duration_ms, year,
      codec, container, bitrate_kbps, bitrate_mode, sample_rate_hz, channels,
      metadata_confidence, file_path, sha256, file_size
    ) VALUES (
      ${TRACK_ID}, ${ALBUM_ID}, 'Xtal', 'xtal', 1, 1, 293000, 1992,
      'flac', 'flac', 900, 'lossless', 44100, 2, 'high', 'library/xtal.flac',
      ${'c'.repeat(64)}, 1024
    )
  `;
  await h.sql`
    INSERT INTO tracks (
      id, album_id, title, title_key, track_no, disc_no, duration_ms, year,
      codec, container, bitrate_kbps, bitrate_mode, sample_rate_hz, channels,
      metadata_confidence, file_path, sha256, file_size
    ) VALUES (
      ${FALLBACK_TRACK_ID}, ${ALBUM_ID}, 'Tha', 'tha', 2, 1, 250000, 1992,
      'flac', 'flac', 900, 'lossless', 44100, 2, 'high', 'library/tha.flac',
      ${'d'.repeat(64)}, 1024
    )
  `;
  // Xtal credits an explicit performer; Tha relies on the album-artist fallback.
  await h.sql`
    INSERT INTO track_artists (track_id, artist_id, position)
    VALUES (${TRACK_ID}, ${PERFORMER_ID}, 0)
  `;
}

async function attemptsFor(h: Harness, trackId: string): Promise<string[]> {
  const rows = await h.sql<{ outcome: string }[]>`
    SELECT outcome FROM track_lyrics_attempts WHERE track_id = ${trackId}
  `;
  return rows.map((row) => row.outcome);
}

describe('lyrics routes with a fake provider chain', () => {
  let h: Harness;
  let token: string;
  const state: FakeLyricsState = { outcome: 'synced', calls: [] };
  const enqueued: { queue: string; data: JobEnvelope; options?: EnqueueOptions }[] = [];

  beforeAll(async () => {
    h = await createHarness({
      lyricsFetcher: createFakeFetcher(state),
      wrapEnqueue: (base) => async (queue, data, options) => {
        enqueued.push({ queue, data, ...(options ? { options } : {}) });
        return base(queue, data, options);
      },
    });
    token = (await login(h.baseUrl)).accessToken;
    await seedLibrary(h);
  });

  afterAll(async () => {
    await h.close();
  });

  it('advertises the lyrics capability and feature', async () => {
    const info = await call<{ capabilities: string[]; features: { lyrics: boolean } }>(
      h.baseUrl,
      'GET',
      '/server/info',
      { token },
    );
    expect(info.status).toBe(200);
    expect(info.body.capabilities).toContain('lyrics');
    expect(info.body.features.lyrics).toBe(true);
  });

  it('answers 404 lyrics_pending on a cache miss, enqueues one job, then serves the cached row', async () => {
    const miss = await call<{ error: { code: string; details?: { reason?: string } } }>(
      h.baseUrl,
      'GET',
      `/tracks/${TRACK_ID}/lyrics`,
      { token },
    );
    expect(miss.status).toBe(404);
    expect(miss.body.error.code).toBe('not_found');
    expect(miss.body.error.details?.reason).toBe('lyrics_pending');

    const job = enqueued.find((entry) => entry.queue === 'lyrics.fetch');
    expect(job?.data).toEqual({ trackId: TRACK_ID });
    expect(job?.options?.singletonKey).toBe(`lyrics:${TRACK_ID}`);

    // The harness runs the real worker handler with the fake provider chain.
    await h.awaitJobs();
    expect(state.calls.at(-1)).toEqual({
      title: 'Xtal',
      artist: 'Richard D. James',
      durationMs: 293_000,
    });

    const hit = await call<TrackLyrics>(h.baseUrl, 'GET', `/tracks/${TRACK_ID}/lyrics`, { token });
    expect(hit.status).toBe(200);
    expect(Object.keys(hit.body).sort()).toEqual([...LYRICS_KEYS].sort());
    expect(hit.body).toMatchObject({
      trackId: TRACK_ID,
      source: 'lrclib',
      instrumental: false,
      synced: true,
      plain: 'Is this the real life?\nIs this just fantasy?',
      lines: [
        { timeMs: 50, text: 'Is this the real life?' },
        { timeMs: 6_510, text: 'Is this just fantasy?' },
      ],
    });
    expect(Number.isNaN(Date.parse(hit.body.fetchedAt))).toBe(false);
    expect(await attemptsFor(h, TRACK_ID)).toEqual([]);

    const rows = await h.sql<{ source: string; provider_id: number; synced_lyrics: string }[]>`
      SELECT source, provider_id, synced_lyrics FROM track_lyrics WHERE track_id = ${TRACK_ID}
    `;
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ source: 'lrclib', provider_id: 19080 });

    // A cached read never enqueues another job.
    const before = enqueued.filter((entry) => entry.queue === 'lyrics.fetch').length;
    await call(h.baseUrl, 'GET', `/tracks/${TRACK_ID}/lyrics`, { token });
    expect(enqueued.filter((entry) => entry.queue === 'lyrics.fetch').length).toBe(before);
  });

  it('uses the album artist as the credited artist when the track has no credit', async () => {
    state.calls.length = 0;
    const pending = await call(h.baseUrl, 'GET', `/tracks/${FALLBACK_TRACK_ID}/lyrics`, { token });
    expect(pending.status).toBe(404);
    await h.awaitJobs();
    expect(state.calls.at(-1)).toEqual({ title: 'Tha', artist: 'Aphex Twin', durationMs: 250_000 });
  });

  it('serves a plain-only answer with synced false and no lines', async () => {
    const trackId = '0194d3f2-7000-7000-8000-000000000013';
    await h.sql`
      INSERT INTO tracks (
        id, album_id, title, title_key, codec, container, bitrate_mode,
        metadata_confidence, file_path, sha256, file_size
      ) VALUES (
        ${trackId}, ${ALBUM_ID}, 'Plain song', 'plain song', 'flac', 'flac', 'lossless',
        'high', 'library/plain.flac', ${'e'.repeat(64)}, 1024
      )
    `;
    state.outcome = 'plain';
    await call(h.baseUrl, 'GET', `/tracks/${trackId}/lyrics`, { token });
    await h.awaitJobs();
    const hit = await call<TrackLyrics>(h.baseUrl, 'GET', `/tracks/${trackId}/lyrics`, { token });
    expect(hit.status).toBe(200);
    expect(hit.body).toMatchObject({
      source: 'lyricsovh',
      instrumental: false,
      synced: false,
      lines: [],
      plain: 'Plain line one\nPlain line two',
    });
    state.outcome = 'synced';
  });

  it('serves an instrumental answer with no text', async () => {
    const trackId = '0194d3f2-7000-7000-8000-000000000014';
    await h.sql`
      INSERT INTO tracks (
        id, album_id, title, title_key, codec, container, bitrate_mode,
        metadata_confidence, file_path, sha256, file_size
      ) VALUES (
        ${trackId}, ${ALBUM_ID}, 'Instrumental piece', 'instrumental piece', 'flac', 'flac', 'lossless',
        'high', 'library/instrumental.flac', ${'f'.repeat(64)}, 1024
      )
    `;
    state.outcome = 'instrumental';
    await call(h.baseUrl, 'GET', `/tracks/${trackId}/lyrics`, { token });
    await h.awaitJobs();
    const hit = await call<TrackLyrics>(h.baseUrl, 'GET', `/tracks/${trackId}/lyrics`, { token });
    expect(hit.status).toBe(200);
    expect(hit.body).toMatchObject({
      source: 'lrclib',
      instrumental: true,
      synced: false,
      plain: null,
      lines: [],
    });
    state.outcome = 'synced';
  });

  it('suppresses a fresh not_found attempt for 30 days and retries once it expires', async () => {
    const trackId = '0194d3f2-7000-7000-8000-000000000015';
    await h.sql`
      INSERT INTO tracks (
        id, album_id, title, title_key, codec, container, bitrate_mode,
        metadata_confidence, file_path, sha256, file_size
      ) VALUES (
        ${trackId}, ${ALBUM_ID}, 'No lyrics song', 'no lyrics song', 'flac', 'flac', 'lossless',
        'high', 'library/nolyrics.flac', ${'1'.repeat(64)}, 1024
      )
    `;
    state.outcome = 'not_found';
    const pending = await call<{ error: { details?: { reason?: string } } }>(
      h.baseUrl,
      'GET',
      `/tracks/${trackId}/lyrics`,
      { token },
    );
    expect(pending.body.error.details?.reason).toBe('lyrics_pending');
    await h.awaitJobs();
    expect(await attemptsFor(h, trackId)).toEqual(['not_found']);

    const before = enqueued.filter((entry) => entry.queue === 'lyrics.fetch').length;
    const miss = await call<{ error: { code: string; details?: { reason?: string } } }>(
      h.baseUrl,
      'GET',
      `/tracks/${trackId}/lyrics`,
      { token },
    );
    expect(miss.status).toBe(404);
    expect(miss.body.error.code).toBe('not_found');
    expect(miss.body.error.details?.reason).toBe('lyrics_not_found');
    expect(enqueued.filter((entry) => entry.queue === 'lyrics.fetch').length).toBe(before);

    await h.sql`
      UPDATE track_lyrics_attempts
      SET attempted_at = now() - interval '31 days'
      WHERE track_id = ${trackId}
    `;
    const retry = await call<{ error: { details?: { reason?: string } } }>(
      h.baseUrl,
      'GET',
      `/tracks/${trackId}/lyrics`,
      { token },
    );
    expect(retry.body.error.details?.reason).toBe('lyrics_pending');
    expect(enqueued.filter((entry) => entry.queue === 'lyrics.fetch').length).toBe(before + 1);
    await h.awaitJobs();
  });

  it('suppresses a fresh unavailable attempt for 15 minutes and retries once it expires', async () => {
    const trackId = '0194d3f2-7000-7000-8000-000000000016';
    await h.sql`
      INSERT INTO tracks (
        id, album_id, title, title_key, codec, container, bitrate_mode,
        metadata_confidence, file_path, sha256, file_size
      ) VALUES (
        ${trackId}, ${ALBUM_ID}, 'Down provider song', 'down provider song', 'flac', 'flac', 'lossless',
        'high', 'library/down.flac', ${'2'.repeat(64)}, 1024
      )
    `;
    state.outcome = 'unavailable';
    await call(h.baseUrl, 'GET', `/tracks/${trackId}/lyrics`, { token });
    await h.awaitJobs();
    expect(await attemptsFor(h, trackId)).toEqual(['unavailable']);

    const before = enqueued.filter((entry) => entry.queue === 'lyrics.fetch').length;
    const miss = await call<{ error: { code: string; details?: { reason?: string } } }>(
      h.baseUrl,
      'GET',
      `/tracks/${trackId}/lyrics`,
      { token },
    );
    expect(miss.status).toBe(404);
    expect(miss.body.error.details?.reason).toBe('lyrics_unavailable');
    expect(enqueued.filter((entry) => entry.queue === 'lyrics.fetch').length).toBe(before);

    await h.sql`
      UPDATE track_lyrics_attempts
      SET attempted_at = now() - interval '16 minutes'
      WHERE track_id = ${trackId}
    `;
    const retry = await call<{ error: { details?: { reason?: string } } }>(
      h.baseUrl,
      'GET',
      `/tracks/${trackId}/lyrics`,
      { token },
    );
    expect(retry.body.error.details?.reason).toBe('lyrics_pending');
    state.outcome = 'synced';
    await h.awaitJobs();
  });

  it('answers 404 for an unknown track and 404 for a malformed id, without enqueuing', async () => {
    const before = enqueued.filter((entry) => entry.queue === 'lyrics.fetch').length;
    const unknown = await call<{ error: { code: string; details?: { resource?: string } } }>(
      h.baseUrl,
      'GET',
      `/tracks/${MISSING_TRACK_ID}/lyrics`,
      { token },
    );
    expect(unknown.status).toBe(404);
    expect(unknown.body.error.code).toBe('not_found');
    expect(unknown.body.error.details?.resource).toBe('track');
    const malformed = await call(h.baseUrl, 'GET', '/tracks/not-a-uuid/lyrics', { token });
    expect(malformed.status).toBe(404);
    expect(enqueued.filter((entry) => entry.queue === 'lyrics.fetch').length).toBe(before);
  });

  it('refreshes synchronously with POST /tracks/{id}/lyrics/refresh and clears the attempt', async () => {
    const trackId = '0194d3f2-7000-7000-8000-000000000017';
    await h.sql`
      INSERT INTO tracks (
        id, album_id, title, title_key, codec, container, bitrate_mode,
        metadata_confidence, file_path, sha256, file_size
      ) VALUES (
        ${trackId}, ${ALBUM_ID}, 'Refresh song', 'refresh song', 'flac', 'flac', 'lossless',
        'high', 'library/refresh.flac', ${'3'.repeat(64)}, 1024
      )
    `;
    await h.sql`
      INSERT INTO track_lyrics_attempts (track_id, outcome)
      VALUES (${trackId}, 'not_found')
    `;
    state.outcome = 'synced';
    const refreshed = await call<TrackLyrics>(
      h.baseUrl,
      'POST',
      `/tracks/${trackId}/lyrics/refresh`,
      { token },
    );
    expect(refreshed.status).toBe(200);
    expect(Object.keys(refreshed.body).sort()).toEqual([...LYRICS_KEYS].sort());
    expect(refreshed.body.synced).toBe(true);
    expect(refreshed.body.lines).toHaveLength(2);
    expect(await attemptsFor(h, trackId)).toEqual([]);

    // The cached read returns the same row the refresh wrote.
    const hit = await call<TrackLyrics>(h.baseUrl, 'GET', `/tracks/${trackId}/lyrics`, { token });
    expect(hit.status).toBe(200);
    expect(hit.body.lines).toEqual(refreshed.body.lines);
  });

  it('records a not_found attempt on a refresh miss and an unavailable attempt on 503', async () => {
    const trackId = '0194d3f2-7000-7000-8000-000000000018';
    await h.sql`
      INSERT INTO tracks (
        id, album_id, title, title_key, codec, container, bitrate_mode,
        metadata_confidence, file_path, sha256, file_size
      ) VALUES (
        ${trackId}, ${ALBUM_ID}, 'Refresh miss song', 'refresh miss song', 'flac', 'flac', 'lossless',
        'high', 'library/refresh-miss.flac', ${'4'.repeat(64)}, 1024
      )
    `;
    state.outcome = 'not_found';
    const miss = await call<{ error: { code: string; details?: { reason?: string } } }>(
      h.baseUrl,
      'POST',
      `/tracks/${trackId}/lyrics/refresh`,
      { token },
    );
    expect(miss.status).toBe(404);
    expect(miss.body.error.code).toBe('not_found');
    expect(miss.body.error.details?.reason).toBe('lyrics_not_found');
    expect(await attemptsFor(h, trackId)).toEqual(['not_found']);

    state.outcome = 'unavailable';
    const down = await call<{ error: { code: string } }>(
      h.baseUrl,
      'POST',
      `/tracks/${trackId}/lyrics/refresh`,
      { token },
    );
    expect(down.status).toBe(503);
    expect(down.body.error.code).toBe('service_unavailable');
    expect(await attemptsFor(h, trackId)).toEqual(['unavailable']);
    state.outcome = 'synced';
  });

  it('removes cached lyrics and attempts when the track is deleted', async () => {
    const trackId = '0194d3f2-7000-7000-8000-000000000019';
    await h.sql`
      INSERT INTO tracks (
        id, album_id, title, title_key, codec, container, bitrate_mode,
        metadata_confidence, file_path, sha256, file_size
      ) VALUES (
        ${trackId}, ${ALBUM_ID}, 'Deleted song', 'deleted song', 'flac', 'flac', 'lossless',
        'high', 'library/deleted.flac', ${'5'.repeat(64)}, 1024
      )
    `;
    await call(h.baseUrl, 'POST', `/tracks/${trackId}/lyrics/refresh`, { token });
    await h.sql`INSERT INTO track_lyrics_attempts (track_id, outcome) VALUES (${trackId}, 'unavailable')`;
    const deleted = await call(h.baseUrl, 'DELETE', `/tracks/${trackId}`, { token });
    expect(deleted.status).toBe(204);
    const lyrics = await h.sql`SELECT 1 FROM track_lyrics WHERE track_id = ${trackId}`;
    const attempts = await h.sql`SELECT 1 FROM track_lyrics_attempts WHERE track_id = ${trackId}`;
    expect(lyrics).toHaveLength(0);
    expect(attempts).toHaveLength(0);
    const after = await call<{ error: { details?: { resource?: string } } }>(
      h.baseUrl,
      'GET',
      `/tracks/${trackId}/lyrics`,
      { token },
    );
    expect(after.status).toBe(404);
    expect(after.body.error.details?.resource).toBe('track');
  });
});

describe('lyrics 10/min refresh bucket', () => {
  let h: Harness;
  let token: string;

  beforeAll(async () => {
    const state: FakeLyricsState = { outcome: 'synced', calls: [] };
    h = await createHarness({
      lyricsFetcher: createFakeFetcher(state),
      overrides: { enableLyrics: true, ENABLE_LYRICS: true },
    });
    token = (await login(h.baseUrl)).accessToken;
    await seedLibrary(h);
  });

  afterAll(async () => {
    await h.close();
  });

  it('answers 429 rate_limited with Retry-After on the 11th refresh in a minute', async () => {
    for (let attempt = 1; attempt <= 10; attempt += 1) {
      const response = await call(h.baseUrl, 'POST', `/tracks/${TRACK_ID}/lyrics/refresh`, { token });
      expect(response.status, `call ${attempt}`).toBe(200);
    }
    const limited = await call<{ error: { code: string } }>(
      h.baseUrl,
      'POST',
      `/tracks/${TRACK_ID}/lyrics/refresh`,
      { token },
    );
    expect(limited.status).toBe(429);
    expect(limited.body.error.code).toBe('rate_limited');
    const retryAfter = Number(limited.headers.get('retry-after'));
    expect(retryAfter).toBeGreaterThan(0);
    expect(retryAfter).toBeLessThanOrEqual(60);
  });
});

describe('lyrics disabled with ENABLE_LYRICS=false', () => {
  let h: Harness;
  let token: string;

  beforeAll(async () => {
    h = await createHarness({
      overrides: { enableLyrics: false, ENABLE_LYRICS: false },
    });
    token = (await login(h.baseUrl)).accessToken;
  });

  afterAll(async () => {
    await h.close();
  });

  it('advertises no capability and answers 404 lyrics_disabled on both routes before spending quota', async () => {
    const info = await call<{ capabilities: string[]; features: { lyrics: boolean } }>(
      h.baseUrl,
      'GET',
      '/server/info',
      { token },
    );
    expect(info.status).toBe(200);
    expect(info.body.capabilities).not.toContain('lyrics');
    expect(info.body.features.lyrics).toBe(false);

    const id = randomUUID();
    for (let attempt = 1; attempt <= 11; attempt += 1) {
      const read = await call<{ error: { code: string; details?: { reason?: string } } }>(
        h.baseUrl,
        'GET',
        `/tracks/${id}/lyrics`,
        { token },
      );
      expect(read.status, `GET call ${attempt}`).toBe(404);
      expect(read.body.error.code).toBe('not_found');
      expect(read.body.error.details?.reason).toBe('lyrics_disabled');

      const refresh = await call<{ error: { code: string; details?: { reason?: string } } }>(
        h.baseUrl,
        'POST',
        `/tracks/${id}/lyrics/refresh`,
        { token },
      );
      expect(refresh.status, `POST call ${attempt}`).toBe(404);
      expect(refresh.body.error.code).toBe('not_found');
      expect(refresh.body.error.details?.reason).toBe('lyrics_disabled');
    }
  });
});
