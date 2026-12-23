import { mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { AlbumEnrichment } from '@berrydisco/contracts';
import { albumCoverRelativePath, sha256Hex, type Enricher } from '@berrydisco/enrichment';
import { call, createHarness, login, type Harness } from '../helpers.js';

const ALBUM_ID = '0194d3f2-5200-7000-8000-000000000001';
const MISSING_ALBUM_ID = '0194d3f2-5200-7000-8000-000000000002';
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
    const trackId = '0194d3f2-5200-7000-8000-000000000011';
    await h.sql`
      INSERT INTO artists (id, name, name_key, sort_name)
      VALUES (${artistId}, 'Aphex Twin', 'aphex twin cover', 'Aphex Twin')
    `;
    await h.sql`
      INSERT INTO albums (id, album_artist_id, title, title_key)
      VALUES (${ALBUM_ID}, ${artistId}, 'Selected Ambient Works 85-92', 'selected ambient works 85-92 cover')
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
