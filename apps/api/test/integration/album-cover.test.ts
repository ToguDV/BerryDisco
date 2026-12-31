import { mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { AlbumEnrichment } from '@berrydisco/contracts';
import { albumCoverRelativePath, sha256Hex, type Enricher } from '@berrydisco/enrichment';
import { call, createHarness, login, type Harness } from '../helpers.js';

const ALBUM_ID = '0194d3f2-5200-7000-8000-000000000001';
const MISSING_ALBUM_ID = '0194d3f2-5200-7000-8000-000000000002';
// A second album with no enrichment row: the presence bit must stay false there.
const PLAIN_ALBUM_ID = '0194d3f2-5200-7000-8000-000000000003';
const TRACK_ID = '0194d3f2-5200-7000-8000-000000000011';
const PLAIN_TRACK_ID = '0194d3f2-5200-7000-8000-000000000012';
const JPEG = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46, 0x49, 0x46]);

describe('GET /albums/{albumId}/cover', () => {
  let h: Harness;
  let token: string;
  const sha256 = sha256Hex(JPEG);

  beforeAll(async () => {
    const detailed: AlbumEnrichment = {
      source: 'deezer',
      musicbrainzId: null,
      deezerId: 12977824,
      title: 'Selected Ambient Works 85-92',
      artistCredit: 'Aphex Twin',
      firstReleaseDate: '1992-02-10',
      primaryType: 'Album',
      secondaryTypes: [],
      tags: [],
      genres: ['Electro'],
      links: [{ type: 'deezer', url: 'https://www.deezer.com/album/12977824' }],
      cover: { contentType: 'image/jpeg', sha256, source: 'deezer' },
      fetchedAt: '2026-12-22T10:00:00.000Z',
    };
    const enricher: Enricher = {
      lookupArtist: async () => {
        throw new Error('unexpected artist lookup');
      },
      lookupAlbum: async () => detailed,
      lookupAlbumDetailed: async () => ({
        enrichment: detailed,
        cover: { bytes: JPEG, contentType: 'image/jpeg', sha256 },
      }),
      lookupTrack: async () => {
        throw new Error('unexpected track lookup');
      },
    };
    h = await createHarness({ enricher });
    token = (await login(h.baseUrl)).accessToken;
    const artistId = '0194d3f2-5200-7000-8000-000000000010';
    const trackId = TRACK_ID;
    await h.sql`
      INSERT INTO artists (id, name, name_key, sort_name)
      VALUES (${artistId}, 'Aphex Twin', 'aphex twin cover', 'Aphex Twin')
    `;
    await h.sql`
      INSERT INTO albums (id, album_artist_id, title, title_key)
      VALUES (${ALBUM_ID}, ${artistId}, 'Selected Ambient Works 85-92', 'selected ambient works 85-92 cover')
    `;
    await h.sql`
      INSERT INTO albums (id, album_artist_id, title, title_key)
      VALUES (${PLAIN_ALBUM_ID}, ${artistId}, 'Plain Album', 'plain album cover')
    `;
    await h.sql`
      INSERT INTO tracks (
        id, album_id, title, title_key, codec, container, bitrate_mode,
        metadata_confidence, file_path, sha256, file_size
      ) VALUES (
        ${trackId}, ${ALBUM_ID}, 'Xtal', 'xtal', 'flac', 'flac', 'lossless',
        'high', ${`${trackId}.flac`}, ${`sha-${trackId}`}, 1000
      )
    `;
    await h.sql`
      INSERT INTO tracks (
        id, album_id, title, title_key, codec, container, bitrate_mode,
        metadata_confidence, file_path, sha256, file_size
      ) VALUES (
        ${PLAIN_TRACK_ID}, ${PLAIN_ALBUM_ID}, 'Plain Song', 'plain song', 'flac', 'flac', 'lossless',
        'high', ${`${PLAIN_TRACK_ID}.flac`}, ${`sha-${PLAIN_TRACK_ID}`}, 1000
      )
    `;
    await h.sql`
      INSERT INTO play_events (
        id, event_id, device_id, track_id, started_at, ms_played, completed, source
      ) VALUES (
        '0194d3f2-5200-7000-8000-000000000021',
        '0194d3f2-5200-7000-8000-000000000031',
        '0194d3f2-5200-7000-8000-000000000041',
        ${trackId}, '2026-06-01T10:00:00Z', 60000, true, 'desktop'
      )
    `;
    await h.sql`
      INSERT INTO metadata_enrichments
        (entity_type, entity_id, source, musicbrainz_id, payload, fetched_at)
      VALUES (
        'album', ${ALBUM_ID}, 'deezer', NULL,
        ${h.sql.json({
          source: 'deezer',
          musicbrainzId: null,
          deezerId: 12977824,
          title: 'Selected Ambient Works 85-92',
          artistCredit: 'Aphex Twin',
          cover: { contentType: 'image/jpeg', sha256, source: 'deezer' },
        })}, now()
      )
    `;
    const path = join(h.workerCtx.derivedRoot, albumCoverRelativePath(sha256, 'image/jpeg'));
    await mkdir(join(h.workerCtx.derivedRoot, 'enrichment', 'album'), { recursive: true });
    await writeFile(path, JPEG);
  });

  afterAll(async () => {
    await h.close();
  });

  it('serves the cached external cover with content type, ETag and cache-control, and answers 304 on If-None-Match', async () => {
    const response = await fetch(`${h.baseUrl}/albums/${ALBUM_ID}/cover`, {
      headers: { authorization: `Bearer ${token}` },
    });
    expect(response.status).toBe(200);
    expect(response.headers.get('content-type')).toBe('image/jpeg');
    expect(response.headers.get('cache-control')).toBe('private, max-age=86400');
    const etag = response.headers.get('etag');
    expect(etag).toBe(`W/"${sha256.slice(0, 16)}"`);
    expect(Buffer.from(await response.arrayBuffer()).equals(JPEG)).toBe(true);

    const notModified = await fetch(`${h.baseUrl}/albums/${ALBUM_ID}/cover`, {
      headers: { authorization: `Bearer ${token}`, 'if-none-match': etag ?? '' },
    });
    expect(notModified.status).toBe(304);
    expect((await notModified.arrayBuffer()).byteLength).toBe(0);
  });

  it('answers 404 no_cover when the album, metadata, cover or file is absent', async () => {
    const missing = await call<{ error: { code: string; details?: { reason?: string } } }>(
      h.baseUrl,
      'GET',
      `/albums/${MISSING_ALBUM_ID}/cover`,
      { token },
    );
    expect(missing.status).toBe(404);
    expect(missing.body.error.code).toBe('not_found');
    expect(missing.body.error.details?.reason).toBe('no_cover');

    await h.sql`
      UPDATE metadata_enrichments
      SET payload = ${h.sql.json({ cover: { contentType: 'image/png', sha256: '0'.repeat(64), source: 'deezer' } })}
      WHERE entity_type = 'album' AND entity_id = ${ALBUM_ID}
    `;
    const fileMissing = await call<{ error: { code: string; details?: { reason?: string } } }>(
      h.baseUrl,
      'GET',
      `/albums/${ALBUM_ID}/cover`,
      { token },
    );
    expect(fileMissing.status).toBe(404);
    expect(fileMissing.body.error.details?.reason).toBe('no_cover');

    await h.sql`
      UPDATE metadata_enrichments
      SET payload = ${h.sql.json({
        cover: { contentType: 'image/jpeg', sha256, source: 'deezer' },
      })}
      WHERE entity_type = 'album' AND entity_id = ${ALBUM_ID}
    `;
  });

  it('flags the external cover presence bit on album, track, search and stats payloads', async () => {
    type AlbumFlag = { id: string; hasCover: boolean; hasExternalCover: boolean };
    type TrackFlag = { id: string; hasCover: boolean; hasExternalCover: boolean };

    const albums = await call<{ items: AlbumFlag[] }>(h.baseUrl, 'GET', '/albums?limit=10', { token });
    expect(albums.status).toBe(200);
    const listed = new Map(albums.body.items.map((album) => [album.id, album]));
    expect(listed.get(ALBUM_ID)).toMatchObject({ hasCover: false, hasExternalCover: true });
    expect(listed.get(PLAIN_ALBUM_ID)).toMatchObject({ hasCover: false, hasExternalCover: false });

    const detail = await call<AlbumFlag>(h.baseUrl, 'GET', `/albums/${ALBUM_ID}`, { token });
    expect(detail.body.hasExternalCover).toBe(true);

    const tracks = await call<{ items: TrackFlag[] }>(
      h.baseUrl,
      'GET',
      `/tracks?albumId=${ALBUM_ID}&limit=10`,
      { token },
    );
    expect(tracks.body.items).toHaveLength(1);
    expect(tracks.body.items[0]).toMatchObject({ id: TRACK_ID, hasCover: false, hasExternalCover: true });

    const plainTracks = await call<{ items: TrackFlag[] }>(
      h.baseUrl,
      'GET',
      `/tracks?albumId=${PLAIN_ALBUM_ID}&limit=10`,
      { token },
    );
    expect(plainTracks.body.items[0]?.hasExternalCover).toBe(false);

    const search = await call<{ albums: AlbumFlag[]; tracks: TrackFlag[] }>(
      h.baseUrl,
      'GET',
      '/search?q=selected%20ambient&types=albums,tracks',
      { token },
    );
    expect(search.status).toBe(200);
    expect(search.body.albums.find((album) => album.id === ALBUM_ID)?.hasExternalCover).toBe(true);
    expect(search.body.tracks.find((track) => track.id === TRACK_ID)?.hasExternalCover).toBe(true);

    const window = 'from=2026-01-01T00:00:00Z&to=2027-01-01T00:00:00Z';
    const trackStats = await call<{ items: (TrackFlag & { trackId: string })[] }>(
      h.baseUrl,
      'GET',
      `/server/stats/tracks?${window}`,
      { token },
    );
    expect(trackStats.body.items[0]).toMatchObject({
      trackId: TRACK_ID,
      hasCover: false,
      hasExternalCover: true,
    });

    const albumStats = await call<{ items: (AlbumFlag & { albumId: string })[] }>(
      h.baseUrl,
      'GET',
      `/server/stats/albums?${window}`,
      { token },
    );
    expect(albumStats.body.items[0]).toMatchObject({
      albumId: ALBUM_ID,
      hasCover: false,
      hasExternalCover: true,
    });
  });

  it('requires authentication', async () => {
    const response = await call<{ error: { code: string } }>(
      h.baseUrl,
      'GET',
      `/albums/${ALBUM_ID}/cover`,
    );
    expect(response.status).toBe(401);
    expect(response.body.error.code).toBe('unauthorized');
  });
});
