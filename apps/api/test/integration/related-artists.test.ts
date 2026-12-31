import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { uuidv7 } from '@berrydisco/db';
import { call, createHarness, login, type Harness } from '../helpers.js';

interface RelatedBody {
  items: { id: string; name: string; albumCount: number; trackCount: number; hasImage: boolean }[];
  total: number;
}

interface ErrorBody {
  error: { code: string };
}

const GENRE_AMBIENT = '0194d3f2-0000-7000-8000-000000000001';
const GENRE_BLUES = '0194d3f2-0000-7000-8000-000000000003';
const GENRE_CLASSICAL = '0194d3f2-0000-7000-8000-000000000004';
const GENRE_ELECTRONIC = '0194d3f2-0000-7000-8000-000000000010';

/**
 * `GET /artists/{artistId}/related` scores shared genres (2 points each, capped at the seed's
 * eight most-used genres) plus shared album credits (1 point each), only returns artists with a
 * positive score, and orders by score descending, name ascending, id ascending.
 */
describe('related artists', () => {
  let h: Harness;
  let token: string;
  let seedId: string;
  let lonelyId: string;

  async function insertArtist(name: string): Promise<string> {
    const id = uuidv7();
    await h.sql`
      INSERT INTO artists (id, name, name_key, sort_name)
      VALUES (${id}, ${name}, ${name.toLowerCase()}, ${name})
    `;
    return id;
  }

  async function insertAlbum(artistId: string, title: string): Promise<string> {
    const id = uuidv7();
    await h.sql`
      INSERT INTO albums (id, album_artist_id, title, title_key)
      VALUES (${id}, ${artistId}, ${title}, ${title.toLowerCase()})
    `;
    return id;
  }

  async function insertTrack(
    albumId: string,
    genres: string | null,
    credits: string[],
    title: string,
  ): Promise<string> {
    const id = uuidv7();
    const sha256 = id.replace(/-/g, '').repeat(2);
    await h.sql`
      INSERT INTO tracks (
        id, album_id, genre_id, title, title_key, codec, container, bitrate_mode,
        metadata_confidence, file_path, sha256, file_size
      ) VALUES (
        ${id}, ${albumId}, ${genres}, ${title}, ${title.toLowerCase()}, 'flac', 'flac',
        'lossless', 'high', ${`/library/${id}.flac`}, ${sha256}, 1000
      )
    `;
    let position = 0;
    for (const artistId of credits) {
      await h.sql`
        INSERT INTO track_artists (track_id, artist_id, position)
        VALUES (${id}, ${artistId}, ${position})
      `;
      position += 1;
    }
    return id;
  }

  beforeAll(async () => {
    h = await createHarness();
    token = (await login(h.baseUrl)).accessToken;

    seedId = await insertArtist('Seed Artist');
    const seedAlbum = await insertAlbum(seedId, 'Seed Album');
    await insertTrack(seedAlbum, GENRE_AMBIENT, [seedId], 'Seed Ambient');
    await insertTrack(seedAlbum, GENRE_ELECTRONIC, [seedId], 'Seed Electronic');

    // Shares two of the seed's genres: 4 points.
    const twinId = await insertArtist('Genre Twin');
    const twinAlbum = await insertAlbum(twinId, 'Twin Album');
    await insertTrack(twinAlbum, GENRE_AMBIENT, [twinId], 'Twin Ambient');
    await insertTrack(twinAlbum, GENRE_ELECTRONIC, [twinId], 'Twin Electronic');

    // Three artists tied at one shared genre (2 points): resolved by display name.
    for (const name of ['Genre Mate', 'Alpha Related', 'Beta Related']) {
      const id = await insertArtist(name);
      const album = await insertAlbum(id, `${name} Album`);
      await insertTrack(album, GENRE_AMBIENT, [id], `${name} Track`);
    }

    // No shared genre, but credited on a track of the seed's album: 1 point.
    const guestId = await insertArtist('Feature Guest');
    await insertTrack(seedAlbum, null, [seedId, guestId], 'Seed Feature');

    // No genre overlap and no shared credit: excluded (score 0).
    const unrelatedId = await insertArtist('Zeta Unrelated');
    const unrelatedAlbum = await insertAlbum(unrelatedId, 'Unrelated Album');
    await insertTrack(unrelatedAlbum, GENRE_BLUES, [unrelatedId], 'Unrelated Track');

    // Artist with no album and no track: never listed even if a signal would exist.
    await insertArtist('Ghost Artist');

    // A seed with a genre nobody else uses has no related artist at all.
    lonelyId = await insertArtist('Lonely Artist');
    const lonelyAlbum = await insertAlbum(lonelyId, 'Lonely Album');
    await insertTrack(lonelyAlbum, GENRE_CLASSICAL, [lonelyId], 'Lonely Track');
  });

  afterAll(async () => {
    await h.close();
  });

  it('orders by score then name, and counts every scored artist in total', async () => {
    const response = await call<RelatedBody>(
      h.baseUrl,
      'GET',
      `/artists/${seedId}/related`,
      { token },
    );
    expect(response.status).toBe(200);
    expect(response.body.items.map((item) => item.name)).toEqual([
      'Genre Twin',
      'Alpha Related',
      'Beta Related',
      'Genre Mate',
      'Feature Guest',
    ]);
    expect(response.body.total).toBe(5);
    // The seed itself never appears; list rows carry counts but no enrichment payload.
    expect(response.body.items.some((item) => item.id === seedId)).toBe(false);
    const guest = response.body.items.find((item) => item.name === 'Feature Guest');
    expect(guest).toMatchObject({ albumCount: 0, trackCount: 1, hasImage: false });
  });

  it('honours limit while total still counts every related artist', async () => {
    const response = await call<RelatedBody>(
      h.baseUrl,
      'GET',
      `/artists/${seedId}/related?limit=2`,
      { token },
    );
    expect(response.status).toBe(200);
    expect(response.body.items.map((item) => item.name)).toEqual([
      'Genre Twin',
      'Alpha Related',
    ]);
    expect(response.body.total).toBe(5);
  });

  it('answers an empty list rather than an alphabetical fallback', async () => {
    const response = await call<RelatedBody>(
      h.baseUrl,
      'GET',
      `/artists/${lonelyId}/related`,
      { token },
    );
    expect(response.status).toBe(200);
    expect(response.body).toEqual({ items: [], total: 0 });
  });

  it('answers 304 for a matching If-None-Match', async () => {
    const first = await call<RelatedBody>(h.baseUrl, 'GET', `/artists/${seedId}/related`, {
      token,
    });
    const etag = first.headers.get('etag');
    expect(etag).toBeTruthy();
    const second = await call<RelatedBody>(h.baseUrl, 'GET', `/artists/${seedId}/related`, {
      token,
      headers: { 'if-none-match': etag! },
    });
    expect(second.status).toBe(304);
  });

  it('rejects an invalid limit and an unknown artist', async () => {
    const badLimit = await call<ErrorBody>(
      h.baseUrl,
      'GET',
      `/artists/${seedId}/related?limit=51`,
      { token },
    );
    expect(badLimit.status).toBe(400);
    expect(badLimit.body.error.code).toBe('invalid_request');

    const missing = await call<ErrorBody>(
      h.baseUrl,
      'GET',
      '/artists/0194d3f2-8f1a-7c3e-9b6d-2a4f5c8e1aff/related',
      { token },
    );
    expect(missing.status).toBe(404);
    expect(missing.body.error.code).toBe('not_found');
  });
});
