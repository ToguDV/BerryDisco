import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { uuidv7, type Sql } from '@berrydisco/db';
import { call, createHarness, login, type Harness } from '../helpers.js';

/**
 * The recommendation surfaces are asserted against a hand-built library rather than uploaded
 * fixtures: the contract promises list length, seed exclusion, reasons and deterministic order,
 * and 24 inserted rows make those claims exact where 24 FLAC imports would only make them slower.
 */

const GENRE_AMBIENT = '0194d3f2-0000-7000-8000-000000000001';
const GENRE_ROCK = '0194d3f2-0000-7000-8000-000000000030';
const ARTIST_1 = '0194d3f2-1000-7000-8000-000000000001';
const ARTIST_2 = '0194d3f2-1000-7000-8000-000000000002';
const ALBUM_1 = '0194d3f2-2000-7000-8000-000000000001';
const ALBUM_2 = '0194d3f2-2000-7000-8000-000000000002';
const DEVICE_ID = '0194d3f2-8000-7000-8000-000000000001';
const MISSING_ID = '0194d3f2-9999-7000-8000-000000000000';

const trackId = (n: number): string =>
  `0194d3f2-3000-7000-8000-${String(n).padStart(12, '0')}`;

const sha = (n: number): string => n.toString(16).padStart(64, '0');

const addedAt = (n: number): string =>
  new Date(Date.UTC(2026, 0, 1) + n * 86_400_000).toISOString();

async function seedLibrary(sql: Sql): Promise<void> {
  await sql`
    INSERT INTO artists (id, name, name_key, sort_name) VALUES
      (${ARTIST_1}, 'Ambient Artist', 'ambient artist', 'Ambient Artist'),
      (${ARTIST_2}, 'Rock Artist', 'rock artist', 'Rock Artist')
  `;
  await sql`
    INSERT INTO albums (id, album_artist_id, title, title_key, year) VALUES
      (${ALBUM_1}, ${ARTIST_1}, 'Ambient Album', 'ambient album', 1992),
      (${ALBUM_2}, ${ARTIST_2}, 'Rock Album', 'rock album', 2004)
  `;
  for (let n = 1; n <= 24; n += 1) {
    const ambient = n <= 12;
    await sql`
      INSERT INTO tracks (
        id, album_id, genre_id, title, title_key, track_no, disc_no, duration_ms, year,
        codec, container, bitrate_kbps, bitrate_mode, sample_rate_hz, channels,
        metadata_confidence, file_path, sha256, file_size, added_at, search_doc
      ) VALUES (
        ${trackId(n)}, ${ambient ? ALBUM_1 : ALBUM_2}, ${ambient ? GENRE_AMBIENT : GENRE_ROCK},
        ${`Track ${n}`}, ${`track ${n}`}, ${n}, 1, 180000, ${ambient ? 1992 : 2004},
        'flac', 'flac', 900, 'lossless', 44100, 2, 'high', ${`library/track-${n}.flac`},
        ${sha(n)}, 1024, ${addedAt(n)}, to_tsvector('simple', ${`Track ${n}`})
      )
    `;
  }
  await sql`
    INSERT INTO track_artists (track_id, artist_id, position)
    SELECT id, ${ARTIST_1}, 0 FROM tracks WHERE album_id = ${ALBUM_1}
  `;
  await sql`
    INSERT INTO track_artists (track_id, artist_id, position)
    SELECT id, ${ARTIST_2}, 0 FROM tracks WHERE album_id = ${ALBUM_2}
  `;
}

async function seedPlay(sql: Sql, track: string, daysAgo: number, times: number): Promise<void> {
  for (let i = 0; i < times; i += 1) {
    await sql`
      INSERT INTO play_events
        (id, event_id, device_id, track_id, started_at, ms_played, completed, source)
      VALUES (
        ${uuidv7()}, ${uuidv7()}, ${DEVICE_ID}, ${track},
        ${new Date(Date.now() - daysAgo * 86_400_000)}, 180000, true, 'cli'
      )
    `;
  }
}

interface RecommendationBody {
  items: { track: { id: string }; reason: string }[];
}

const REASONS = ['similar_to', 'because_you_play', 'rediscover'];

function ids(body: RecommendationBody): string[] {
  return body.items.map((item) => item.track.id);
}

describe('recommendations with play history', () => {
  let h: Harness;
  let token: string;

  beforeAll(async () => {
    h = await createHarness();
    token = (await login(h.baseUrl)).accessToken;
    await seedLibrary(h.sql);
    // Four old plays on 13, two on 18, one each on 14/16/17 older than the 30-day window,
    // and one recent play on 15 that must not count as forgotten.
    await seedPlay(h.sql, trackId(13), 60, 4);
    await seedPlay(h.sql, trackId(18), 50, 2);
    await seedPlay(h.sql, trackId(14), 45, 1);
    await seedPlay(h.sql, trackId(17), 41, 1);
    await seedPlay(h.sql, trackId(16), 40, 1);
    await seedPlay(h.sql, trackId(15), 2, 1);
  });

  afterAll(async () => {
    await h.close();
  });

  it('returns exactly 20 rows, excludes the seed track and states a reason on every row', async () => {
    const response = await call<RecommendationBody>(
      h.baseUrl,
      'GET',
      `/recommendations/radio?seedType=track&seedId=${trackId(1)}`,
      { token },
    );
    expect(response.status).toBe(200);
    expect(response.body.items).toHaveLength(20);
    expect(ids(response.body)).not.toContain(trackId(1));
    expect(new Set(ids(response.body)).size).toBe(20);
    for (const item of response.body.items) {
      expect(REASONS).toContain(item.reason);
      expect(item.track.id).toMatch(/^0194d3f2-3000-7000-8000-/);
    }
    // Similar first, then the fill. The seed's own album is fully ranked before the behavioural
    // stage starts, which is what `similar_to` means.
    expect(response.body.items.slice(0, 11).map((item) => item.reason)).toEqual(
      Array.from({ length: 11 }, () => 'similar_to'),
    );
    expect(response.body.items.slice(11).every((item) => item.reason !== 'similar_to')).toBe(true);
  });

  it('is deterministic for the same library and seed', async () => {
    const first = await call<RecommendationBody>(
      h.baseUrl,
      'GET',
      `/recommendations/radio?seedType=track&seedId=${trackId(1)}`,
      { token },
    );
    const second = await call<RecommendationBody>(
      h.baseUrl,
      'GET',
      `/recommendations/radio?seedType=track&seedId=${trackId(1)}`,
      { token },
    );
    expect(ids(second.body)).toEqual(ids(first.body));
    expect(second.headers.get('etag')).toBe(first.headers.get('etag'));

    const revalidated = await call(
      h.baseUrl,
      'GET',
      `/recommendations/radio?seedType=track&seedId=${trackId(1)}`,
      { token, headers: { 'if-none-match': first.headers.get('etag') ?? '' } },
    );
    expect(revalidated.status).toBe(304);
  });

  it('honours limit', async () => {
    const response = await call<RecommendationBody>(
      h.baseUrl,
      'GET',
      `/recommendations/radio?seedType=track&seedId=${trackId(1)}&limit=5`,
      { token },
    );
    expect(response.status).toBe(200);
    expect(response.body.items).toHaveLength(5);
  });

  it('starts radio from an album with that album ranked first', async () => {
    const response = await call<RecommendationBody>(
      h.baseUrl,
      'GET',
      `/recommendations/radio?seedType=album&seedId=${ALBUM_2}`,
      { token },
    );
    expect(response.status).toBe(200);
    // ALBUM_2 holds tracks 13–24, which the album condition ranks before anything else the
    // similarity predicate would also accept; the fill may only follow.
    expect(ids(response.body).slice(0, 12)).toEqual(
      Array.from({ length: 12 }, (_, index) => trackId(13 + index)),
    );
    expect(
      response.body.items.slice(0, 12).every((item) => item.reason === 'similar_to'),
    ).toBe(true);
    expect(response.body.items.slice(12).every((item) => item.reason !== 'similar_to')).toBe(true);
    expect(response.body.items.length).toBeGreaterThan(12);
  });

  it('starts radio from an artist with the tracks credited to that artist first', async () => {
    const response = await call<RecommendationBody>(
      h.baseUrl,
      'GET',
      `/recommendations/radio?seedType=artist&seedId=${ARTIST_1}`,
      { token },
    );
    expect(response.status).toBe(200);
    // ARTIST_1 is credited on ALBUM_1 (tracks 1–12). Ties inside the similarity stage break on
    // title_key, so the ambient album leads in that order and the rock rows can only follow.
    expect(ids(response.body).slice(0, 12)).toEqual([
      trackId(1),
      trackId(10),
      trackId(11),
      trackId(12),
      trackId(2),
      trackId(3),
      trackId(4),
      trackId(5),
      trackId(6),
      trackId(7),
      trackId(8),
      trackId(9),
    ]);
    expect(
      response.body.items.slice(0, 12).every((item) => item.reason === 'similar_to'),
    ).toBe(true);
    for (const item of response.body.items) expect(REASONS).toContain(item.reason);
  });

  it('answers 404 for a seed the library does not have', async () => {
    for (const seedType of ['track', 'album', 'artist']) {
      const response = await call<{ error: { code: string } }>(
        h.baseUrl,
        'GET',
        `/recommendations/radio?seedType=${seedType}&seedId=${MISSING_ID}`,
        { token },
      );
      expect(response.status).toBe(404);
      expect(response.body.error.code).toBe('not_found');
    }
  });

  it('rejects an unknown seed kind and a missing seed id with 400', async () => {
    const unknownKind = await call<{ error: { code: string } }>(
      h.baseUrl,
      'GET',
      `/recommendations/radio?seedType=playlist&seedId=${trackId(1)}`,
      { token },
    );
    expect(unknownKind.status).toBe(400);
    expect(unknownKind.body.error.code).toBe('invalid_request');

    const missingId = await call<{ error: { code: string } }>(
      h.baseUrl,
      'GET',
      '/recommendations/radio?seedType=track',
      { token },
    );
    expect(missingId.status).toBe(400);
  });

  it('rejects a limit outside 1..50 on every surface with 400', async () => {
    for (const limit of ['0', '51']) {
      for (const path of [
        `/recommendations/radio?seedType=track&seedId=${trackId(1)}&limit=${limit}`,
        `/recommendations/forgotten?limit=${limit}`,
        `/recommendations/discovery?limit=${limit}`,
      ]) {
        const response = await call<{ error: { code: string } }>(h.baseUrl, 'GET', path, { token });
        expect(response.status).toBe(400);
        expect(response.body.error.code).toBe('invalid_request');
      }
    }
  });

  it('requires authentication on every recommendation surface', async () => {
    for (const path of [
      `/recommendations/radio?seedType=track&seedId=${trackId(1)}`,
      '/recommendations/forgotten',
      '/recommendations/discovery',
    ]) {
      const response = await call(h.baseUrl, 'GET', path);
      expect(response.status).toBe(401);
    }
  });

  it('lists forgotten favourites by play count, excluding recent plays and unplayed tracks', async () => {
    const response = await call<RecommendationBody>(
      h.baseUrl,
      'GET',
      '/recommendations/forgotten',
      { token },
    );
    expect(response.status).toBe(200);
    expect(ids(response.body)).toEqual([
      trackId(13),
      trackId(18),
      trackId(14),
      trackId(17),
      trackId(16),
    ]);
    expect(response.body.items.every((item) => item.reason === 'rediscover')).toBe(true);
    expect(ids(response.body)).not.toContain(trackId(15));
    expect(ids(response.body)).not.toContain(trackId(2));
  });

  it('caps forgotten favourites with limit', async () => {
    const response = await call<RecommendationBody>(
      h.baseUrl,
      'GET',
      '/recommendations/forgotten?limit=2',
      { token },
    );
    expect(ids(response.body)).toEqual([trackId(13), trackId(18)]);
  });

  it('discovers from the genres and artists the account plays, never recommending a played row', async () => {
    const response = await call<RecommendationBody>(
      h.baseUrl,
      'GET',
      '/recommendations/discovery?limit=6',
      { token },
    );
    expect(response.status).toBe(200);
    // Every play is on the rock album, so the six newest unplayed rock tracks come first.
    expect(ids(response.body)).toEqual([
      trackId(24),
      trackId(23),
      trackId(22),
      trackId(21),
      trackId(20),
      trackId(19),
    ]);
    expect(response.body.items.every((item) => item.reason === 'because_you_play')).toBe(true);

    const wider = await call<RecommendationBody>(
      h.baseUrl,
      'GET',
      '/recommendations/discovery?limit=20',
      { token },
    );
    for (const played of [13, 14, 15, 16, 17, 18]) {
      expect(ids(wider.body)).not.toContain(trackId(played));
    }
  });
});

describe('recommendations in a library with no play history', () => {
  let h: Harness;
  let token: string;

  beforeAll(async () => {
    h = await createHarness();
    token = (await login(h.baseUrl)).accessToken;
    await seedLibrary(h.sql);
  });

  afterAll(async () => {
    await h.close();
  });

  it('still fills radio from metadata, labelling the fill rediscover', async () => {
    const response = await call<RecommendationBody>(
      h.baseUrl,
      'GET',
      `/recommendations/radio?seedType=track&seedId=${trackId(1)}`,
      { token },
    );
    expect(response.status).toBe(200);
    expect(response.body.items).toHaveLength(20);
    expect(ids(response.body)).not.toContain(trackId(1));
    expect(response.body.items.some((item) => item.reason === 'because_you_play')).toBe(false);
    expect(response.body.items.some((item) => item.reason === 'rediscover')).toBe(true);
  });

  it('degrades discovery to the newest unplayed tracks with reason rediscover', async () => {
    const response = await call<RecommendationBody>(
      h.baseUrl,
      'GET',
      '/recommendations/discovery?limit=3',
      { token },
    );
    expect(response.status).toBe(200);
    expect(ids(response.body)).toEqual([trackId(24), trackId(23), trackId(22)]);
    expect(response.body.items.every((item) => item.reason === 'rediscover')).toBe(true);
  });

  it('returns no forgotten favourites instead of inventing them', async () => {
    const response = await call<RecommendationBody>(
      h.baseUrl,
      'GET',
      '/recommendations/forgotten',
      { token },
    );
    expect(response.status).toBe(200);
    expect(response.body.items).toEqual([]);
  });
});

describe('recommendations with analysed tracks (ADR-0012 signal 1)', () => {
  let h: Harness;
  let token: string;

  /** A 512-dim embedding with a single signed basis component, so every cosine below is exact by construction. */
  const basis = (component: number, sign: 1 | -1 = 1): number[] => {
    const embedding = new Array<number>(512).fill(0);
    embedding[component] = sign;
    return embedding;
  };

  async function seedFeature(
    sql: Sql,
    track: string,
    embedding: number[],
    analyzerVersion: string,
  ): Promise<void> {
    // ARCHITECTURE §6: a `done` row always carries the complete feature set (CHECK-enforced).
    await sql`
      INSERT INTO track_features (
        track_id, status, bpm, key, scale, energy, valence, loudness, danceability, embedding,
        source, analyzer_version, attempts
      ) VALUES (
        ${track}, 'done', 120, 'C', 'major', 0.5, 0.5, -8, 0.5, ${embedding},
        'signal-fallback', ${analyzerVersion}, 1
      )
    `;
  }

  beforeAll(async () => {
    h = await createHarness();
    token = (await login(h.baseUrl)).accessToken;
    await seedLibrary(h.sql);
    const window20 = 'berrydisco-signal-1+window20s';
    // Seed track 1 and track 5 share an embedding (cosine 1); track 3 is orthogonal (0),
    // track 2 is opposite (-1). Track 4's identical embedding carries a different window
    // suffix, so it is not comparable with the seed and must not be scored (ADR-0012 amendment).
    // Tracks 6-12 have no feature row at all.
    await seedFeature(h.sql, trackId(1), basis(0), window20);
    await seedFeature(h.sql, trackId(5), basis(0), window20);
    await seedFeature(h.sql, trackId(3), basis(1), window20);
    await seedFeature(h.sql, trackId(2), basis(0, -1), window20);
    await seedFeature(h.sql, trackId(4), basis(0), 'berrydisco-signal-1+window60s');
  });

  afterAll(async () => {
    await h.close();
  });

  it('ranks track-seeded similar_to by embedding cosine, unscored candidates last in metadata order', async () => {
    const response = await call<RecommendationBody>(
      h.baseUrl,
      'GET',
      `/recommendations/radio?seedType=track&seedId=${trackId(1)}`,
      { token },
    );
    expect(response.status).toBe(200);
    // Metadata alone would lead with track 10 (title_key order inside the seed's album); the
    // identical embedding puts track 5 first, then cosine 0, then cosine -1. Track 4 (different
    // window suffix) and the unanalysed tracks follow in metadata (title_key) order.
    expect(ids(response.body).slice(0, 3)).toEqual([trackId(5), trackId(3), trackId(2)]);
    expect(ids(response.body).slice(3, 11)).toEqual([
      trackId(10),
      trackId(11),
      trackId(12),
      trackId(4),
      trackId(6),
      trackId(7),
      trackId(8),
      trackId(9),
    ]);
    expect(response.body.items[0]?.reason).toBe('similar_to');
    expect(response.body.items.slice(0, 11).every((item) => item.reason === 'similar_to')).toBe(true);
    expect(ids(response.body)).not.toContain(trackId(1));
  });

  it('falls back to metadata similarity when the seed track has no done feature row', async () => {
    const response = await call<RecommendationBody>(
      h.baseUrl,
      'GET',
      `/recommendations/radio?seedType=track&seedId=${trackId(6)}`,
      { token },
    );
    expect(response.status).toBe(200);
    // Track 6 was never analysed, so no candidate is scored against it even though tracks
    // 2-5 carry embeddings: the seed album leads in title_key order, as before signal 1.
    expect(ids(response.body).slice(0, 3)).toEqual([trackId(1), trackId(10), trackId(11)]);
    expect(response.body.items.slice(0, 3).every((item) => item.reason === 'similar_to')).toBe(true);
  });
});

describe('recommendations in an empty library', () => {
  let h: Harness;
  let token: string;

  beforeAll(async () => {
    h = await createHarness();
    token = (await login(h.baseUrl)).accessToken;
  });

  afterAll(async () => {
    await h.close();
  });

  it('answers 200 with an empty list rather than failing', async () => {
    for (const path of ['/recommendations/forgotten', '/recommendations/discovery']) {
      const response = await call<RecommendationBody>(h.baseUrl, 'GET', path, { token });
      expect(response.status).toBe(200);
      expect(response.body.items).toEqual([]);
    }
  });

  it('answers 404 for radio, whose seed id cannot exist in an empty library', async () => {
    // The empty-list promise is Forgotten favourites and Discovery only: radio's seed is required
    // input, and a seed the library does not contain is the documented `404 not_found`.
    for (const seedType of ['track', 'album', 'artist']) {
      const response = await call<{ error: { code: string } }>(
        h.baseUrl,
        'GET',
        `/recommendations/radio?seedType=${seedType}&seedId=${trackId(1)}`,
        { token },
      );
      expect(response.status).toBe(404);
      expect(response.body.error.code).toBe('not_found');
    }
  });

  it('advertises the capability and the feature flag on the reference server', async () => {
    const response = await call<{
      capabilities: string[];
      features: { recommendations: boolean };
    }>(h.baseUrl, 'GET', '/server/info', { token });
    expect(response.body.capabilities).toContain('recommendations');
    expect(response.body.features.recommendations).toBe(true);
  });
});
