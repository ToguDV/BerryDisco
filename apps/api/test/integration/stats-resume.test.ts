import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { call, createHarness, login, type Harness } from '../helpers.js';
import { yearInReviewStats } from '../../src/repositories/stats.js';

/**
 * M3 exit criterion 3 (ROADMAP): stats match a hand-written SQL ground truth
 * for 10 tracks, including a track played twice in one session — plus the
 * multi-device resume read (`GET /server/playback`) over the same events.
 * Tracks are indexed rows only (stats and resume never touch audio files);
 * every event is ingested through `POST /playback/events`.
 */
const ARTIST_1 = '0194d3f2-8f1a-7c3e-9b6d-2a4f5c8e1001';
const ARTIST_2 = '0194d3f2-8f1a-7c3e-9b6d-2a4f5c8e1002';
const ALBUM_1 = '0194d3f2-8f1a-7c3e-9b6d-2a4f5c8e2001';
const ALBUM_2 = '0194d3f2-8f1a-7c3e-9b6d-2a4f5c8e2002';
const DEVICE_1 = '0194d3f2-8f1a-7c3e-9b6d-2a4f5c8e3001';
const DEVICE_2 = '0194d3f2-8f1a-7c3e-9b6d-2a4f5c8e3002';

const trackId = (n: number): string =>
  `0194d3f2-8f1a-7c3e-9b6d-2a4f5c8e4${String(n).padStart(3, '0')}`;
const T1 = trackId(1);
const T2 = trackId(2);
const T3 = trackId(3);
const T7 = trackId(7);

interface EventInput {
  deviceId: string;
  trackId: string;
  startedAt: string;
  msPlayed: number;
  completed?: boolean;
  positionMs?: number;
}

describe('stats.detail and playback.resume', () => {
  let h: Harness;
  let token: string;

  async function postEvents(events: EventInput[]): Promise<void> {
    const response = await call<{ accepted: number; duplicates: number }>(
      h.baseUrl,
      'POST',
      '/playback/events',
      {
        token,
        body: {
          events: events.map((event) => ({
            eventId: randomUUID(),
            source: 'cli',
            completed: false,
            ...event,
          })),
        },
      },
    );
    expect(response.status).toBe(202);
    expect(response.body.accepted).toBe(events.length);
  }

  beforeAll(async () => {
    h = await createHarness();
    token = (await login(h.baseUrl)).accessToken;
    const sql = h.sql;

    await sql`INSERT INTO artists (id, name, name_key, sort_name)
      VALUES (${ARTIST_1}, 'Artist One', 'artist one', 'Artist One'),
             (${ARTIST_2}, 'Artist Two', 'artist two', 'Artist Two')`;
    await sql`INSERT INTO albums (id, album_artist_id, title, title_key, year, cover_sha256)
      VALUES (${ALBUM_1}, ${ARTIST_1}, 'Album One', 'album one', 2020, ${'a'.repeat(64)}),
             (${ALBUM_2}, ${ARTIST_2}, 'Album Two', 'album two', 2021, NULL)`;
    // Artist One carries a cached photo; Artist Two has no enrichment row at all.
    await sql`INSERT INTO metadata_enrichments
        (entity_type, entity_id, source, musicbrainz_id, payload, fetched_at)
      VALUES (
        'artist', ${ARTIST_1}, 'musicbrainz', 'f22942d8-1f0c-4c3d-9e2d-1a2b3c4d5e6f',
        ${sql.json({ image: { contentType: 'image/png', sha256: 'b'.repeat(64) } })}, now()
      )`;

    for (let n = 1; n <= 10; n += 1) {
      const albumId = n <= 6 ? ALBUM_1 : ALBUM_2;
      await sql`
        INSERT INTO tracks (
          id, album_id, title, title_key, track_no, disc_no, duration_ms, year,
          codec, container, bitrate_mode, metadata_confidence, file_path, sha256, file_size
        ) VALUES (
          ${trackId(n)}, ${albumId}, ${`Track ${String(n).padStart(2, '0')}`},
          ${`track ${String(n).padStart(2, '0')}`}, ${n}, 0, 180000, 2020,
          'flac', 'flac', 'lossless', 'high',
          ${`album/track-${n}.flac`}, ${String(n).padStart(64, '0')}, 1000
        )
      `;
    }
    // T1: Artist One. T2: Artist One + Artist Two. T3: no credit (album-artist
    // fallback). T7: Artist Two. The rest are credited but never played.
    await sql`INSERT INTO track_artists (track_id, artist_id, position) VALUES
      (${T1}, ${ARTIST_1}, 0),
      (${T2}, ${ARTIST_1}, 0), (${T2}, ${ARTIST_2}, 1),
      (${T7}, ${ARTIST_2}, 0)`;

    await postEvents([
      // One session, two listens of T1.
      { deviceId: DEVICE_1, trackId: T1, startedAt: '2026-03-05T10:00:00Z', msPlayed: 1000, completed: true },
      { deviceId: DEVICE_1, trackId: T1, startedAt: '2026-03-05T10:05:00Z', msPlayed: 2000 },
      { deviceId: DEVICE_2, trackId: T2, startedAt: '2026-03-06T11:00:00Z', msPlayed: 3000, completed: true },
      // No positionMs: resume reports msPlayed as the position.
      { deviceId: DEVICE_1, trackId: T3, startedAt: '2026-06-15T12:00:00Z', msPlayed: 4000 },
      // Exactly on the 2026 window start (inclusive) ...
      { deviceId: DEVICE_1, trackId: T7, startedAt: '2026-01-01T00:00:00Z', msPlayed: 5000 },
      // ... and an earlier listen the 2026 window must exclude.
      { deviceId: DEVICE_1, trackId: T7, startedAt: '2025-12-31T23:59:59Z', msPlayed: 6000 },
    ]);
  });

  afterAll(async () => {
    await h.close();
  });

  it('advertises stats.detail and playback.resume on /server/info', async () => {
    const info = await call<{
      capabilities: string[];
      features: { statsDetail: boolean; multiDeviceResume: boolean; search: boolean };
    }>(h.baseUrl, 'GET', '/server/info', { token });
    expect(info.body.capabilities).toContain('stats.detail');
    expect(info.body.capabilities).toContain('playback.resume');
    expect(info.body.features).toMatchObject({
      statsDetail: true,
      multiDeviceResume: true,
      // Search shipped in the same contract revision (`feat/search-api`), so the flag is on.
      search: true,
    });
  });

  it('per-track stats match the hand-written SQL ground truth', async () => {
    const groundTruth = await h.sql<{
      id: string;
      play_count: number;
      total_ms_played: string;
      completed_count: number;
      last_played_at: Date;
    }[]>`
      SELECT track_id::text AS id, count(*)::int AS play_count,
             sum(ms_played)::bigint AS total_ms_played,
             count(*) FILTER (WHERE completed)::int AS completed_count,
             max(started_at) AS last_played_at
      FROM play_events
      WHERE started_at >= '2026-01-01T00:00:00Z' AND started_at < '2027-01-01T00:00:00Z'
      GROUP BY track_id
    `;
    const expected = new Map(
      groundTruth.map((row) => [
        row.id,
        {
          playCount: row.play_count,
          totalMsPlayed: Number(row.total_ms_played),
          completedCount: row.completed_count,
          lastPlayedAt: new Date(row.last_played_at).toISOString(),
        },
      ]),
    );
    expect(expected.size).toBe(4);

    const response = await call<{
      items: {
        trackId: string;
        title: string;
        albumTitle: string;
        playCount: number;
        totalMsPlayed: number;
        completedCount: number;
        lastPlayedAt: string;
        hasCover: boolean;
      }[];
      from: string | null;
      to: string | null;
    }>(h.baseUrl, 'GET', '/server/stats/tracks?from=2026-01-01T00:00:00Z&to=2027-01-01T00:00:00Z', {
      token,
    });
    expect(response.status).toBe(200);
    expect(response.body.from).toBe('2026-01-01T00:00:00.000Z');
    expect(response.body.items).toHaveLength(4);
    for (const item of response.body.items) {
      expect({
        playCount: item.playCount,
        totalMsPlayed: item.totalMsPlayed,
        completedCount: item.completedCount,
        lastPlayedAt: item.lastPlayedAt,
      }).toEqual(expected.get(item.trackId));
    }
    // The twice-in-one-session track ranks first, and the 2025 listen is out.
    expect(response.body.items[0]).toMatchObject({ trackId: T1, playCount: 2, title: 'Track 01' });
    expect(response.body.items.find((item) => item.trackId === T7)?.playCount).toBe(1);
    // `hasCover` mirrors the album's embedded cover flag, so the stats row can show real art.
    expect(response.body.items.find((item) => item.trackId === T1)?.hasCover).toBe(true);
    expect(response.body.items.find((item) => item.trackId === T7)?.hasCover).toBe(false);
  });

  it('sorts the ranking by the requested metric', async () => {
    const response = await call<{ items: { trackId: string }[] }>(
      h.baseUrl,
      'GET',
      '/server/stats/tracks?from=2026-01-01T00:00:00Z&to=2027-01-01T00:00:00Z&sort=lastPlayedAt',
      { token },
    );
    expect(response.body.items[0]!.trackId).toBe(T3);
  });

  it('rejects an inverted window with 400', async () => {
    const response = await call(
      h.baseUrl,
      'GET',
      '/server/stats/tracks?from=2026-06-01T00:00:00Z&to=2026-01-01T00:00:00Z',
      { token },
    );
    expect(response.status).toBe(400);
    expect((response.body as { error: { code: string } }).error.code).toBe('invalid_request');
  });

  it('per-album and per-artist aggregates follow the same window', async () => {
    const window = 'from=2026-01-01T00:00:00Z&to=2027-01-01T00:00:00Z';
    const albums = await call<{
      items: {
        albumId: string;
        playCount: number;
        playedTrackCount: number;
        albumArtistName: string;
        hasCover: boolean;
      }[];
    }>(h.baseUrl, 'GET', `/server/stats/albums?${window}`, { token });
    expect(albums.body.items).toHaveLength(2);
    expect(albums.body.items[0]).toMatchObject({
      albumId: ALBUM_1,
      albumArtistName: 'Artist One',
      playCount: 4,
      playedTrackCount: 3,
      hasCover: true,
    });
    expect(albums.body.items.find((item) => item.albumId === ALBUM_2)?.hasCover).toBe(false);

    const artists = await call<{
      items: {
        artistId: string;
        name: string;
        playCount: number;
        playedTrackCount: number;
        hasImage: boolean;
      }[];
    }>(h.baseUrl, 'GET', `/server/stats/artists?${window}`, { token });
    const byId = new Map(artists.body.items.map((item) => [item.artistId, item]));
    // Artist One: T1 x2 + T2 (co-credit) + T3 (album-artist fallback) = 4 plays, 3 tracks.
    expect(byId.get(ARTIST_1)).toMatchObject({
      name: 'Artist One',
      playCount: 4,
      playedTrackCount: 3,
      hasImage: true,
    });
    // Artist Two: T2 (co-credit) + T7 = 2 plays, 2 tracks, and no cached photo.
    expect(byId.get(ARTIST_2)).toMatchObject({
      name: 'Artist Two',
      playCount: 2,
      playedTrackCount: 2,
      hasImage: false,
    });
  });

  it('year-in-review aggregates the calendar year', async () => {
    const response = await call<{
      year: number;
      playCount: number;
      totalMsPlayed: number;
      completedCount: number;
      uniqueTrackCount: number;
      uniqueAlbumCount: number;
      uniqueArtistCount: number;
      firstPlayedAt: string | null;
      lastPlayedAt: string | null;
      byMonth: { month: number; playCount: number; totalMsPlayed: number }[];
      topTracks: { trackId: string; playCount: number }[];
    }>(h.baseUrl, 'GET', '/server/stats/year-in-review?year=2026', { token });
    const body = response.body;
    expect(body).toMatchObject({
      year: 2026,
      playCount: 5,
      totalMsPlayed: 15000,
      completedCount: 2,
      uniqueTrackCount: 4,
      uniqueAlbumCount: 2,
      uniqueArtistCount: 2,
      firstPlayedAt: '2026-01-01T00:00:00.000Z',
      lastPlayedAt: '2026-06-15T12:00:00.000Z',
    });
    expect(body.byMonth).toHaveLength(12);
    expect(body.byMonth[0]).toEqual({ month: 1, playCount: 1, totalMsPlayed: 5000 });
    expect(body.byMonth[2]).toEqual({ month: 3, playCount: 3, totalMsPlayed: 6000 });
    expect(body.byMonth[5]).toEqual({ month: 6, playCount: 1, totalMsPlayed: 4000 });
    expect(body.byMonth[10]).toEqual({ month: 11, playCount: 0, totalMsPlayed: 0 });
    expect(body.topTracks[0]).toMatchObject({ trackId: T1, playCount: 2 });
  });

  it('buckets months in UTC even when the session time zone is not UTC', async () => {
    // The 2026-01-01T00:00Z listen (T7, 5000 ms) is 2025-12-31 19:00 in
    // America/Bogota: a bare `extract(month FROM started_at)` puts it in
    // December and the twelve buckets stop summing to playCount. The contract
    // promises UTC calendar months (openapi.yaml `YearInReviewStats`).
    const conn = await h.sql.reserve();
    try {
      await conn.unsafe(`SET TIME ZONE 'America/Bogota'`);
      const data = await yearInReviewStats(conn, 2026);
      expect(data.playCount).toBe(5);
      expect(data.byMonth.reduce((sum, m) => sum + m.playCount, 0)).toBe(5);
      expect(data.byMonth[0]).toEqual({ month: 1, playCount: 1, totalMsPlayed: 5000 });
      expect(data.byMonth[11]).toEqual({ month: 12, playCount: 0, totalMsPlayed: 0 });
    } finally {
      await conn.unsafe(`SET TIME ZONE 'UTC'`).catch(() => undefined);
      conn.release();
    }
  });

  it('resume returns the latest position per device across devices', async () => {
    await postEvents([
      { deviceId: DEVICE_1, trackId: T7, startedAt: '2026-07-01T09:00:00Z', msPlayed: 10000, positionMs: 10000 },
      { deviceId: DEVICE_1, trackId: T7, startedAt: '2026-07-01T10:00:00Z', msPlayed: 95000, positionMs: 90000 },
      { deviceId: DEVICE_2, trackId: T7, startedAt: '2026-07-01T11:00:00Z', msPlayed: 50000, positionMs: 45000 },
    ]);

    const byTrack = await call<{
      items: { deviceId: string; positionMs: number; msPlayed: number }[];
    }>(h.baseUrl, 'GET', `/server/playback?trackId=${T7}`, { token });
    // One row per device (the 09:00 event on DEVICE_1 is superseded), newest first.
    expect(byTrack.body.items).toHaveLength(2);
    expect(byTrack.body.items[0]).toMatchObject({ deviceId: DEVICE_2, positionMs: 45000 });
    expect(byTrack.body.items[1]).toMatchObject({ deviceId: DEVICE_1, positionMs: 90000, msPlayed: 95000 });

    const pair = await call<{ items: { positionMs: number }[] }>(
      h.baseUrl,
      'GET',
      `/server/playback?deviceId=${DEVICE_1}&trackId=${T7}`,
      { token },
    );
    expect(pair.body.items).toHaveLength(1);
    expect(pair.body.items[0]!.positionMs).toBe(90000);

    // The pre-positionMs event on T3 reports msPlayed as its position.
    const legacy = await call<{ items: { positionMs: number; msPlayed: number }[] }>(
      h.baseUrl,
      'GET',
      `/server/playback?deviceId=${DEVICE_1}&trackId=${T3}`,
      { token },
    );
    expect(legacy.body.items[0]).toMatchObject({ positionMs: 4000, msPlayed: 4000 });
  });

  it('has the index matching the resume DISTINCT ON order', async () => {
    // Without `(device_id, track_id, started_at DESC, received_at DESC, id DESC)`
    // the unfiltered resume read sorts the whole play_events table
    // (migration 0007_play_events_indexes.sql).
    const rows = await h.sql<{ indexdef: string }[]>`
      SELECT indexdef FROM pg_indexes
      WHERE indexname = 'play_events_device_track_started_idx'
    `;
    expect(rows).toHaveLength(1);
    expect(rows[0]!.indexdef).toContain('device_id, track_id');
    expect(rows[0]!.indexdef).toContain('started_at DESC');
  });

  it('requires authentication', async () => {
    for (const path of ['/server/stats/tracks', '/server/stats/year-in-review', '/server/playback']) {
      const response = await call(h.baseUrl, 'GET', path);
      expect(response.status).toBe(401);
    }
  });
});
