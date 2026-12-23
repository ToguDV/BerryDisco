import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type {
  AlbumEnrichment,
  ArtistEnrichment,
  TrackEnrichment,
} from '@berrydisco/contracts';
import {
  EnrichmentNotFoundError,
  EnrichmentUnavailableError,
  type Enricher,
} from '@berrydisco/enrichment';
import { call, createHarness, login, type Harness } from '../helpers.js';

const ARTIST_ID = '0194d3f2-5000-7000-8000-000000000001';
const PERFORMER_ID = '0194d3f2-5000-7000-8000-000000000002';
const ALBUM_ID = '0194d3f2-6000-7000-8000-000000000001';
const TRACK_ID = '0194d3f2-7000-7000-8000-000000000001';
const FALLBACK_TRACK_ID = '0194d3f2-7000-7000-8000-000000000002';

const ARTIST_KEYS = [
  'area',
  'beginDate',
  'disambiguation',
  'endDate',
  'fetchedAt',
  'musicbrainzId',
  'name',
  'sortName',
  'source',
  'tags',
  'type',
];
const ALBUM_KEYS = [
  'artistCredit',
  'fetchedAt',
  'firstReleaseDate',
  'musicbrainzId',
  'primaryType',
  'secondaryTypes',
  'source',
  'tags',
  'title',
];
const TRACK_KEYS = [
  'artistCredit',
  'fetchedAt',
  'firstReleaseDate',
  'isrcs',
  'lengthMs',
  'musicbrainzId',
  'source',
  'tags',
  'title',
];

function expectExactKeys(value: Record<string, unknown>, keys: string[]): void {
  expect(Object.keys(value).sort()).toEqual([...keys].sort());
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
      ${'a'.repeat(64)}, 1024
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
      ${'b'.repeat(64)}, 1024
    )
  `;
  // Only Xtal credits an explicit performer; Tha relies on the album artist fallback.
  await h.sql`
    INSERT INTO track_artists (track_id, artist_id, position)
    VALUES (${TRACK_ID}, ${PERFORMER_ID}, 0)
  `;
}

async function attemptsFor(
  h: Harness,
  entityType: 'artist' | 'album' | 'track',
  entityId: string,
): Promise<string[]> {
  const rows = await h.sql<{ outcome: string }[]>`
    SELECT outcome FROM metadata_enrichment_attempts
    WHERE entity_type = ${entityType} AND entity_id = ${entityId}
    ORDER BY attempted_at
  `;
  return rows.map((row) => row.outcome);
}

interface EnrichmentCall {
  kind: 'artist' | 'album' | 'track';
  input: Record<string, string>;
}

type FailureMode = 'none' | 'not_found' | 'unavailable';

interface FakeEnricherState {
  failure: FailureMode;
  artistTag: string;
  albumTag: string;
  trackTag: string;
  counter: number;
}

function createFakeEnricher(state: FakeEnricherState): {
  enricher: Enricher;
  calls: EnrichmentCall[];
} {
  const calls: EnrichmentCall[] = [];
  const nextFetchedAt = (): string => {
    state.counter += 1;
    return new Date(Date.UTC(2026, 11, 14, 10, state.counter, 0)).toISOString();
  };
  const failIfNeeded = (): void => {
    if (state.failure === 'not_found') throw new EnrichmentNotFoundError();
    if (state.failure === 'unavailable') throw new EnrichmentUnavailableError('http_error');
  };
  const enricher: Enricher = {
    async lookupArtist({ name }): Promise<ArtistEnrichment> {
      calls.push({ kind: 'artist', input: { name } });
      failIfNeeded();
      return {
        source: 'musicbrainz',
        musicbrainzId: 'f22942d8-1f0c-4c3d-9e2d-1a2b3c4d5e6f',
        name,
        sortName: name,
        type: 'Person',
        area: 'Cornwall',
        beginDate: '1971-08-18',
        endDate: null,
        disambiguation: null,
        tags: [state.artistTag],
        fetchedAt: nextFetchedAt(),
      };
    },
    async lookupAlbum({ title, artist }): Promise<AlbumEnrichment> {
      calls.push({ kind: 'album', input: { title, artist } });
      failIfNeeded();
      return {
        source: 'musicbrainz',
        musicbrainzId: '3a6f2e1c-9b7d-4a5e-8c6f-0d1e2f3a4b5c',
        title,
        artistCredit: artist,
        firstReleaseDate: '1992-02-12',
        primaryType: 'Album',
        secondaryTypes: [],
        tags: [state.albumTag],
        fetchedAt: nextFetchedAt(),
      };
    },
    async lookupTrack({ title, artist }): Promise<TrackEnrichment> {
      calls.push({ kind: 'track', input: { title, artist } });
      failIfNeeded();
      return {
        source: 'musicbrainz',
        musicbrainzId: '5c4b3a2d-1e0f-4a6b-9c8d-7e6f5a4b3c2d',
        title,
        artistCredit: artist,
        lengthMs: 293000,
        firstReleaseDate: '1992-02-12',
        isrcs: ['GBBPJ9200001'],
        tags: [state.trackTag],
        fetchedAt: nextFetchedAt(),
      };
    },
  };
  return { enricher, calls };
}

describe('enrichment routes with a fake enricher', () => {
  let h: Harness;
  let token: string;
  const state: FakeEnricherState = {
    failure: 'none',
    artistTag: 'ambient',
    albumTag: 'ambient',
    trackTag: 'ambient',
    counter: 0,
  };
  let calls: EnrichmentCall[];

  beforeAll(async () => {
    const fake = createFakeEnricher(state);
    calls = fake.calls;
    h = await createHarness({
      enricher: fake.enricher,
    });
    token = (await login(h.baseUrl)).accessToken;
    await seedLibrary(h);
  });

  afterAll(async () => {
    await h.close();
  });

  it('advertises the capability and returns null enrichment on detail reads before a fetch', async () => {
    const info = await call<{
      capabilities: string[];
      features: { externalEnrichment: boolean };
    }>(h.baseUrl, 'GET', '/server/info', { token });
    expect(info.status).toBe(200);
    expect(info.body.capabilities).toContain('enrichment.musicbrainz');
    expect(info.body.features.externalEnrichment).toBe(true);

    const artist = await call<Record<string, unknown>>(
      h.baseUrl,
      'GET',
      `/artists/${ARTIST_ID}`,
      { token },
    );
    expect(artist.body).toHaveProperty('enrichment', null);
    const album = await call<Record<string, unknown>>(h.baseUrl, 'GET', `/albums/${ALBUM_ID}`, {
      token,
    });
    expect(album.body).toHaveProperty('enrichment', null);
    const track = await call<Record<string, unknown>>(h.baseUrl, 'GET', `/tracks/${TRACK_ID}`, {
      token,
    });
    expect(track.body).toHaveProperty('enrichment', null);

    const artists = await call<{ items: Record<string, unknown>[] }>(h.baseUrl, 'GET', '/artists', {
      token,
    });
    const albums = await call<{ items: Record<string, unknown>[] }>(h.baseUrl, 'GET', '/albums', {
      token,
    });
    const tracks = await call<{ items: Record<string, unknown>[] }>(h.baseUrl, 'GET', '/tracks', {
      token,
    });
    for (const item of [...artists.body.items, ...albums.body.items, ...tracks.body.items]) {
      expect(Object.hasOwn(item, 'enrichment')).toBe(false);
    }
  });

  it('enriches an artist, persists the row and returns it on the detail read', async () => {
    const response = await call<ArtistEnrichment>(
      h.baseUrl,
      'POST',
      `/artists/${ARTIST_ID}/enrich`,
      { token },
    );
    expect(response.status).toBe(200);
    const enrichment = response.body;
    expectExactKeys(enrichment as unknown as Record<string, unknown>, ARTIST_KEYS);
    expect(enrichment).toMatchObject({
      source: 'musicbrainz',
      musicbrainzId: 'f22942d8-1f0c-4c3d-9e2d-1a2b3c4d5e6f',
      name: 'Aphex Twin',
      sortName: 'Aphex Twin',
      type: 'Person',
      area: 'Cornwall',
      beginDate: '1971-08-18',
      endDate: null,
      disambiguation: null,
      tags: ['ambient'],
    });
    expect(new Date(enrichment.fetchedAt).toISOString()).toBe(enrichment.fetchedAt);
    expect(calls.at(-1)).toEqual({ kind: 'artist', input: { name: 'Aphex Twin' } });

    const detail = await call<{ enrichment: ArtistEnrichment }>(
      h.baseUrl,
      'GET',
      `/artists/${ARTIST_ID}`,
      { token },
    );
    expect(detail.body.enrichment).toEqual(enrichment);

    const rows = await h.sql<{ count: number }[]>`
      SELECT count(*)::int AS count FROM metadata_enrichments
      WHERE entity_type = 'artist' AND entity_id = ${ARTIST_ID}
    `;
    expect(rows[0]!.count).toBe(1);
  });

  it('enriches an album with artist credit and exposes it on the detail read', async () => {
    const response = await call<AlbumEnrichment>(
      h.baseUrl,
      'POST',
      `/albums/${ALBUM_ID}/enrich`,
      { token },
    );
    expect(response.status).toBe(200);
    const enrichment = response.body;
    expectExactKeys(enrichment as unknown as Record<string, unknown>, ALBUM_KEYS);
    expect(enrichment).toMatchObject({
      source: 'musicbrainz',
      musicbrainzId: '3a6f2e1c-9b7d-4a5e-8c6f-0d1e2f3a4b5c',
      title: 'Selected Ambient Works 85-92',
      artistCredit: 'Aphex Twin',
      firstReleaseDate: '1992-02-12',
      primaryType: 'Album',
      secondaryTypes: [],
      tags: ['ambient'],
    });
    expect(calls.at(-1)).toEqual({
      kind: 'album',
      input: { title: 'Selected Ambient Works 85-92', artist: 'Aphex Twin' },
    });

    const detail = await call<{ enrichment: AlbumEnrichment }>(
      h.baseUrl,
      'GET',
      `/albums/${ALBUM_ID}`,
      { token },
    );
    expect(detail.body.enrichment).toEqual(enrichment);
  });

  it('enriches a track with its primary credited artist, falling back to the album artist', async () => {
    const primary = await call<TrackEnrichment>(
      h.baseUrl,
      'POST',
      `/tracks/${TRACK_ID}/enrich`,
      { token },
    );
    expect(primary.status).toBe(200);
    const enrichment = primary.body;
    expectExactKeys(enrichment as unknown as Record<string, unknown>, TRACK_KEYS);
    expect(enrichment).toMatchObject({
      source: 'musicbrainz',
      musicbrainzId: '5c4b3a2d-1e0f-4a6b-9c8d-7e6f5a4b3c2d',
      title: 'Xtal',
      artistCredit: 'Richard D. James',
      lengthMs: 293000,
      firstReleaseDate: '1992-02-12',
      isrcs: ['GBBPJ9200001'],
      tags: ['ambient'],
    });
    expect(calls.at(-1)).toEqual({
      kind: 'track',
      input: { title: 'Xtal', artist: 'Richard D. James' },
    });

    const detail = await call<{ enrichment: TrackEnrichment }>(
      h.baseUrl,
      'GET',
      `/tracks/${TRACK_ID}`,
      { token },
    );
    expect(detail.body.enrichment).toEqual(enrichment);

    const fallback = await call<TrackEnrichment>(
      h.baseUrl,
      'POST',
      `/tracks/${FALLBACK_TRACK_ID}/enrich`,
      { token },
    );
    expect(fallback.status).toBe(200);
    expect(calls.at(-1)).toEqual({
      kind: 'track',
      input: { title: 'Tha', artist: 'Aphex Twin' },
    });
  });

  it('replaces the cached row on a re-enrich instead of creating a second one', async () => {
    state.artistTag = 'electronic';
    const refreshed = await call<ArtistEnrichment>(
      h.baseUrl,
      'POST',
      `/artists/${ARTIST_ID}/enrich`,
      { token },
    );
    expect(refreshed.status).toBe(200);
    expect(refreshed.body.tags).toEqual(['electronic']);
    expect(refreshed.body.fetchedAt).not.toBe('2026-12-14T10:01:00.000Z');

    const detail = await call<{ enrichment: ArtistEnrichment }>(
      h.baseUrl,
      'GET',
      `/artists/${ARTIST_ID}`,
      { token },
    );
    expect(detail.body.enrichment).toEqual(refreshed.body);

    const rows = await h.sql<{ count: number }[]>`
      SELECT count(*)::int AS count FROM metadata_enrichments
      WHERE entity_type = 'artist' AND entity_id = ${ARTIST_ID}
    `;
    expect(rows[0]!.count).toBe(1);
  });

  it('answers 404 not_found for a missing entity without calling the enricher', async () => {
    const before = calls.length;
    for (const [resource, id] of [
      ['artists', randomUUID()],
      ['albums', randomUUID()],
      ['tracks', randomUUID()],
    ] as const) {
      const response = await call<{ error: { code: string } }>(
        h.baseUrl,
        'POST',
        `/${resource}/${id}/enrich`,
        { token },
      );
      expect(response.status, resource).toBe(404);
      expect(response.body.error.code, resource).toBe('not_found');
    }
    expect(calls).toHaveLength(before);
  });

  it('maps EnrichmentNotFoundError to 404 not_found and leaves the cache intact', async () => {
    const before = await h.sql<{ payload: unknown }[]>`
      SELECT payload FROM metadata_enrichments
      WHERE entity_type = 'artist' AND entity_id = ${ARTIST_ID}
    `;
    state.failure = 'not_found';
    const response = await call<{ error: { code: string; message: string } }>(
      h.baseUrl,
      'POST',
      `/artists/${ARTIST_ID}/enrich`,
      { token },
    );
    state.failure = 'none';
    expect(response.status).toBe(404);
    expect(response.body.error.code).toBe('not_found');
    expect(response.body.error.message).toBe('No metadata match was found.');

    const after = await h.sql<{ payload: unknown }[]>`
      SELECT payload FROM metadata_enrichments
      WHERE entity_type = 'artist' AND entity_id = ${ARTIST_ID}
    `;
    expect(after).toEqual(before);
    expect(await attemptsFor(h, 'artist', ARTIST_ID)).toEqual(['not_found']);
  });

  it('maps EnrichmentUnavailableError to 503 service_unavailable', async () => {
    state.failure = 'unavailable';
    const response = await call<{ error: { code: string; message: string } }>(
      h.baseUrl,
      'POST',
      `/tracks/${TRACK_ID}/enrich`,
      { token },
    );
    state.failure = 'none';
    expect(response.status).toBe(503);
    expect(response.body.error.code).toBe('service_unavailable');
    expect(response.body.error.message).toBe('Metadata provider did not answer.');
    expect(await attemptsFor(h, 'track', TRACK_ID)).toEqual(['unavailable']);
  });

  it('deletes cached track and emptied-album enrichment when tracks are deleted', async () => {
    const before = await h.sql<{ count: number }[]>`
      SELECT count(*)::int AS count FROM metadata_enrichments
      WHERE entity_type = 'track' AND entity_id = ${FALLBACK_TRACK_ID}
    `;
    expect(before[0]!.count).toBe(1);
    await h.sql`
      INSERT INTO metadata_enrichment_attempts (entity_type, entity_id, outcome)
      VALUES
        ('track', ${FALLBACK_TRACK_ID}, 'not_found'),
        ('album', ${ALBUM_ID}, 'unavailable')
    `;

    const deleted = await call(h.baseUrl, 'DELETE', `/tracks/${FALLBACK_TRACK_ID}`, { token });
    expect(deleted.status).toBe(204);

    const rows = await h.sql<{ count: number }[]>`
      SELECT count(*)::int AS count FROM metadata_enrichments
      WHERE entity_type = 'track' AND entity_id = ${FALLBACK_TRACK_ID}
    `;
    expect(rows[0]!.count).toBe(0);
    expect(await attemptsFor(h, 'track', FALLBACK_TRACK_ID)).toEqual([]);
    const kept = await h.sql<{ count: number }[]>`
      SELECT count(*)::int AS count FROM metadata_enrichments
      WHERE entity_type = 'track' AND entity_id = ${TRACK_ID}
    `;
    expect(kept[0]!.count).toBe(1);

    const albumBefore = await h.sql<{ count: number }[]>`
      SELECT count(*)::int AS count FROM metadata_enrichments
      WHERE entity_type = 'album' AND entity_id = ${ALBUM_ID}
    `;
    expect(albumBefore[0]!.count).toBe(1);
    expect(await attemptsFor(h, 'album', ALBUM_ID)).toEqual(['unavailable']);

    const lastTrack = await call(h.baseUrl, 'DELETE', `/tracks/${TRACK_ID}`, { token });
    expect(lastTrack.status).toBe(204);

    const albums = await h.sql<{ count: number }[]>`
      SELECT count(*)::int AS count FROM albums WHERE id = ${ALBUM_ID}
    `;
    expect(albums[0]!.count).toBe(0);
    const orphaned = await h.sql<{ count: number }[]>`
      SELECT count(*)::int AS count FROM metadata_enrichments
      WHERE (entity_type = 'album' AND entity_id = ${ALBUM_ID})
         OR (entity_type = 'track' AND entity_id = ${TRACK_ID})
    `;
    expect(orphaned[0]!.count).toBe(0);
    expect(await attemptsFor(h, 'album', ALBUM_ID)).toEqual([]);
    expect(await attemptsFor(h, 'track', TRACK_ID)).toEqual([]);
  });
});

describe('enrichment disabled with ENABLE_ENRICHMENT=false', () => {
  let h: Harness;
  let token: string;

  beforeAll(async () => {
    h = await createHarness({
      overrides: {
        enableEnrichment: false,
        ENABLE_ENRICHMENT: false,
      },
    });
    token = (await login(h.baseUrl)).accessToken;
  });

  afterAll(async () => {
    await h.close();
  });

  it('advertises no capability and answers 404 not_found on every enrich route', async () => {
    const info = await call<{
      capabilities: string[];
      features: { externalEnrichment: boolean };
    }>(h.baseUrl, 'GET', '/server/info', { token });
    expect(info.status).toBe(200);
    expect(info.body.capabilities).not.toContain('enrichment.musicbrainz');
    expect(info.body.features.externalEnrichment).toBe(false);

    const id = randomUUID();
    for (const resource of ['artists', 'albums', 'tracks']) {
      const response = await call<{
        error: { code: string; details?: { reason?: string } };
      }>(h.baseUrl, 'POST', `/${resource}/${id}/enrich`, { token });
      expect(response.status, resource).toBe(404);
      expect(response.body.error.code, resource).toBe('not_found');
      expect(response.body.error.details?.reason, resource).toBe('enrichment_disabled');
    }
  });

  it('answers 404 on 11 calls to every enrich route without spending a rate limit', async () => {
    const id = randomUUID();
    for (const resource of ['artists', 'albums', 'tracks']) {
      for (let attempt = 1; attempt <= 11; attempt += 1) {
        const response = await call<{
          error: { code: string; details?: { reason?: string } };
        }>(h.baseUrl, 'POST', `/${resource}/${id}/enrich`, { token });
        expect(response.status, `${resource} call ${attempt}`).toBe(404);
        expect(response.body.error.code, `${resource} call ${attempt}`).toBe('not_found');
        expect(response.body.error.details?.reason, `${resource} call ${attempt}`).toBe(
          'enrichment_disabled',
        );
      }
    }
  });
});

describe('enrichment 10/min shared rate limit', () => {
  let h: Harness;
  let token: string;

  beforeAll(async () => {
    const state: FakeEnricherState = {
      failure: 'none',
      artistTag: 'ambient',
      albumTag: 'ambient',
      trackTag: 'ambient',
      counter: 0,
    };
    const fake = createFakeEnricher(state);
    h = await createHarness({
      overrides: {
        enableEnrichment: true,
        enrichmentContact: 'ops@berrydisco.app',
        ENABLE_ENRICHMENT: true,
        ENRICHMENT_CONTACT: 'ops@berrydisco.app',
      },
      enricher: fake.enricher,
    });
    token = (await login(h.baseUrl)).accessToken;
    await seedLibrary(h);
  });

  afterAll(async () => {
    await h.close();
  });

  it('spends one bucket across artists, albums and tracks and limits the 11th request', async () => {
    const targets = [
      `/artists/${ARTIST_ID}/enrich`,
      `/albums/${ALBUM_ID}/enrich`,
      `/tracks/${TRACK_ID}/enrich`,
    ] as const;
    for (let index = 0; index < 10; index += 1) {
      const path = targets[index % targets.length]!;
      const response = await call(h.baseUrl, 'POST', path, { token });
      expect(response.status, `request ${index + 1} to ${path}`).toBe(200);
    }
    for (const path of targets) {
      const limited = await call<{ error: { code: string } }>(
        h.baseUrl,
        'POST',
        path,
        { token },
      );
      expect(limited.status, path).toBe(429);
      expect(limited.body.error.code, path).toBe('rate_limited');
      const retryAfter = Number(limited.headers.get('retry-after'));
      expect(Number.isInteger(retryAfter), path).toBe(true);
      expect(retryAfter, path).toBeGreaterThan(0);
      expect(retryAfter, path).toBeLessThanOrEqual(60);
    }
  });
});

describe('enrichment lookup racing an entity deletion', () => {
  let h: Harness;
  let token: string;
  let lookupStarted!: Promise<void>;
  let releaseLookup!: () => void;

  beforeAll(async () => {
    let signalStarted!: () => void;
    lookupStarted = new Promise<void>((resolve) => {
      signalStarted = resolve;
    });
    const gate = new Promise<void>((resolve) => {
      releaseLookup = resolve;
    });
    const enricher: Enricher = {
      async lookupArtist(): Promise<ArtistEnrichment> {
        throw new Error('unexpected artist lookup');
      },
      async lookupAlbum(): Promise<AlbumEnrichment> {
        throw new Error('unexpected album lookup');
      },
      async lookupTrack({ title, artist }): Promise<TrackEnrichment> {
        signalStarted();
        await gate;
        return {
          source: 'musicbrainz',
          musicbrainzId: '5c4b3a2d-1e0f-4a6b-9c8d-7e6f5a4b3c2d',
          title,
          artistCredit: artist,
          lengthMs: 293000,
          firstReleaseDate: '1992-02-12',
          isrcs: ['GBBPJ9200001'],
          tags: ['ambient'],
          fetchedAt: '2026-12-14T10:00:00.000Z',
        };
      },
    };
    h = await createHarness({
      overrides: {
        enableEnrichment: true,
        enrichmentContact: 'ops@berrydisco.app',
        ENABLE_ENRICHMENT: true,
        ENRICHMENT_CONTACT: 'ops@berrydisco.app',
      },
      enricher,
    });
    token = (await login(h.baseUrl)).accessToken;
    await seedLibrary(h);
  });

  afterAll(async () => {
    await h.close();
  });

  it('answers 404 and stores no cache row when the track is deleted during the lookup', async () => {
    const pending = call<{ error: { code: string } }>(
      h.baseUrl,
      'POST',
      `/tracks/${TRACK_ID}/enrich`,
      { token },
    );
    await lookupStarted;
    let deletedStatus = 0;
    try {
      const deleted = await call(h.baseUrl, 'DELETE', `/tracks/${TRACK_ID}`, { token });
      deletedStatus = deleted.status;
    } finally {
      releaseLookup();
    }
    expect(deletedStatus).toBe(204);

    const response = await pending;
    expect(response.status).toBe(404);
    expect(response.body.error.code).toBe('not_found');

    const rows = await h.sql<{ count: number }[]>`
      SELECT count(*)::int AS count FROM metadata_enrichments
      WHERE entity_type = 'track' AND entity_id = ${TRACK_ID}
    `;
    expect(rows[0]!.count).toBe(0);
  });
});

describe('manual refresh attempts (ADR-0027)', () => {
  let h: Harness;
  let token: string;
  const state: FakeEnricherState = {
    failure: 'none',
    artistTag: 'ambient',
    albumTag: 'ambient',
    trackTag: 'ambient',
    counter: 0,
  };

  beforeAll(async () => {
    const fake = createFakeEnricher(state);
    h = await createHarness({ enricher: fake.enricher });
    token = (await login(h.baseUrl)).accessToken;
    await seedLibrary(h);
  });

  afterAll(async () => {
    await h.close();
  });

  it('records failed manual attempts and clears them on a successful refresh', async () => {
    state.failure = 'not_found';
    const notFound = await call<{ error: { code: string } }>(
      h.baseUrl,
      'POST',
      `/artists/${ARTIST_ID}/enrich`,
      { token },
    );
    expect(notFound.status).toBe(404);
    expect(await attemptsFor(h, 'artist', ARTIST_ID)).toEqual(['not_found']);

    state.failure = 'unavailable';
    const unavailable = await call<{ error: { code: string } }>(
      h.baseUrl,
      'POST',
      `/artists/${ARTIST_ID}/enrich`,
      { token },
    );
    expect(unavailable.status).toBe(503);
    expect(await attemptsFor(h, 'artist', ARTIST_ID)).toEqual(['unavailable']);

    state.failure = 'none';
    const refreshed = await call<ArtistEnrichment>(
      h.baseUrl,
      'POST',
      `/artists/${ARTIST_ID}/enrich`,
      { token },
    );
    expect(refreshed.status).toBe(200);
    expect(await attemptsFor(h, 'artist', ARTIST_ID)).toEqual([]);
    const cached = await h.sql<{ count: number }[]>`
      SELECT count(*)::int AS count FROM metadata_enrichments
      WHERE entity_type = 'artist' AND entity_id = ${ARTIST_ID}
    `;
    expect(cached[0]!.count).toBe(1);
  });
});

describe('legacy cached enrichment payloads (ADR-0028)', () => {
  let h: Harness;
  let token: string;

  beforeAll(async () => {
    const state: FakeEnricherState = {
      failure: 'none',
      artistTag: 'ambient',
      albumTag: 'ambient',
      trackTag: 'ambient',
      counter: 0,
    };
    const fake = createFakeEnricher(state);
    h = await createHarness({ enricher: fake.enricher });
    token = (await login(h.baseUrl)).accessToken;
    await seedLibrary(h);
  });

  afterAll(async () => {
    await h.close();
  });

  it('decodes rows cached before ADR-0028 on detail reads and omits them from lists', async () => {
    const fetchedAt = '2026-12-01T00:00:00.000Z';
    const payloads = {
      artist: {
        source: 'musicbrainz',
        musicbrainzId: 'f22942d8-1f0c-4c3d-9e2d-1a2b3c4d5e6f',
        name: 'Aphex Twin',
        sortName: 'Aphex Twin',
        type: 'Person',
        area: 'Cornwall',
        beginDate: '1971-08-18',
        endDate: null,
        disambiguation: null,
        tags: ['ambient'],
        fetchedAt,
      },
      album: {
        source: 'musicbrainz',
        musicbrainzId: '3a6f2e1c-9b7d-4a5e-8c6f-0d1e2f3a4b5c',
        title: 'Selected Ambient Works 85-92',
        artistCredit: 'Aphex Twin',
        firstReleaseDate: '1992-02-12',
        primaryType: 'Album',
        secondaryTypes: [],
        tags: ['ambient'],
        fetchedAt,
      },
      track: {
        source: 'musicbrainz',
        musicbrainzId: '5c4b3a2d-1e0f-4a6b-9c8d-7e6f5a4b3c2d',
        title: 'Xtal',
        artistCredit: 'Richard D. James',
        lengthMs: 293000,
        firstReleaseDate: '1992-02-12',
        isrcs: ['GBBPJ9200001'],
        tags: ['ambient'],
        fetchedAt,
      },
    };
    const ids = { artist: ARTIST_ID, album: ALBUM_ID, track: TRACK_ID };
    for (const entityType of ['artist', 'album', 'track'] as const) {
      await h.sql`
        INSERT INTO metadata_enrichments
          (entity_type, entity_id, source, musicbrainz_id, payload, fetched_at)
        VALUES (
          ${entityType}, ${ids[entityType]}, 'musicbrainz', ${payloads[entityType].musicbrainzId},
          ${h.sql.json(payloads[entityType])}, ${new Date(fetchedAt)}
        )
      `;
    }

    for (const [resource, id, entityType] of [
      ['artists', ARTIST_ID, 'artist'],
      ['albums', ALBUM_ID, 'album'],
      ['tracks', TRACK_ID, 'track'],
    ] as const) {
      const detail = await call<{ enrichment: Record<string, unknown> }>(
        h.baseUrl,
        'GET',
        `/${resource}/${id}`,
        { token },
      );
      expect(detail.status, entityType).toBe(200);
      expect(detail.body.enrichment, entityType).toEqual(payloads[entityType]);
      for (const field of ['description', 'wikipediaUrl', 'aliases', 'genres', 'members', 'links', 'image']) {
        expect(Object.hasOwn(detail.body.enrichment, field), `${entityType}.${field}`).toBe(false);
      }
    }

    for (const resource of ['artists', 'albums', 'tracks']) {
      const list = await call<{ items: Record<string, unknown>[] }>(
        h.baseUrl,
        'GET',
        `/${resource}`,
        { token },
      );
      for (const item of list.body.items) {
        expect(Object.hasOwn(item, 'enrichment'), resource).toBe(false);
      }
    }
  });

  it('sanitises a corrupt stored payload on detail reads instead of crashing', async () => {
    await h.sql`
      UPDATE metadata_enrichments
      SET payload = ${h.sql.json({
        source: 'musicbrainz',
        musicbrainzId: 'f22942d8-1f0c-4c3d-9e2d-1a2b3c4d5e6f',
        name: 'Aphex Twin',
        tags: 'not-an-array',
        description: 42,
        links: [
          { type: 'wikipedia', url: 'javascript:alert(1)' },
          { type: 'discogs', url: 'https://www.discogs.com/artist/1234' },
        ],
        image: { contentType: 'image/svg+xml', sha256: 'not-a-digest' },
      })}
      WHERE entity_type = 'artist' AND entity_id = ${ARTIST_ID}
    `;
    const detail = await call<{ enrichment: Record<string, unknown> }>(
      h.baseUrl,
      'GET',
      `/artists/${ARTIST_ID}`,
      { token },
    );
    expect(detail.status).toBe(200);
    expect(detail.body.enrichment).toEqual({
      source: 'musicbrainz',
      musicbrainzId: 'f22942d8-1f0c-4c3d-9e2d-1a2b3c4d5e6f',
      name: 'Aphex Twin',
      links: [{ type: 'discogs', url: 'https://www.discogs.com/artist/1234' }],
      fetchedAt: '2026-12-01T00:00:00.000Z',
    });
    expect(Object.hasOwn(detail.body.enrichment, 'image')).toBe(false);
    expect(Object.hasOwn(detail.body.enrichment, 'description')).toBe(false);
  });
});
