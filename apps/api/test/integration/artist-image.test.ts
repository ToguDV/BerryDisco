import { mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { ArtistEnrichment } from '@berrydisco/contracts';
import {
  artistImageRelativePath,
  sha256Hex,
  type Enricher,
} from '@berrydisco/enrichment';
import { call, createHarness, login, type Harness } from '../helpers.js';

const ARTIST_ID = '0194d3f2-5100-7000-8000-000000000001';
const MISSING_ARTIST_ID = '0194d3f2-5100-7000-8000-000000000002';
const DETAIL_ARTIST_ID = '0194d3f2-5100-7000-8000-000000000003';
const PNG = Buffer.from([
  0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x00, 0x00, 0x0d, 0x49, 0x48, 0x44, 0x52,
]);

describe('GET /artists/{artistId}/image', () => {
  let h: Harness;
  let token: string;
  const sha256 = sha256Hex(PNG);

  beforeAll(async () => {
    const detailed: ArtistEnrichment = {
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
      description: 'Richard David James is an English electronic musician.',
      wikipediaUrl: 'https://en.wikipedia.org/wiki/Aphex_Twin',
      aliases: ['AFX'],
      genres: ['ambient'],
      members: [],
      links: [{ type: 'wikipedia', url: 'https://en.wikipedia.org/wiki/Aphex_Twin' }],
      image: { contentType: 'image/png', sha256 },
      fetchedAt: '2026-12-22T10:00:00.000Z',
    };
    const enricher: Enricher = {
      lookupArtist: async () => detailed,
      lookupArtistDetailed: async () => ({
        enrichment: detailed,
        image: { bytes: PNG, contentType: 'image/png', sha256 },
      }),
      lookupAlbum: async () => {
        throw new Error('unexpected album lookup');
      },
      lookupTrack: async () => {
        throw new Error('unexpected track lookup');
      },
    };
    h = await createHarness({ enricher });
    token = (await login(h.baseUrl)).accessToken;
    await h.sql`
      INSERT INTO artists (id, name, name_key, sort_name) VALUES
        (${ARTIST_ID}, 'Aphex Twin', 'aphex twin', 'Aphex Twin'),
        (${DETAIL_ARTIST_ID}, 'Aphex Twin', 'aphex twin detail', 'Aphex Twin')
    `;
    await h.sql`
      INSERT INTO metadata_enrichments
        (entity_type, entity_id, source, musicbrainz_id, payload, fetched_at)
      VALUES (
        'artist', ${ARTIST_ID}, 'musicbrainz', 'f22942d8-1f0c-4c3d-9e2d-1a2b3c4d5e6f',
        ${h.sql.json({ image: { contentType: 'image/png', sha256 } })}, now()
      )
    `;
    const path = join(h.workerCtx.derivedRoot, artistImageRelativePath(sha256, 'image/png'));
    await mkdir(join(h.workerCtx.derivedRoot, 'enrichment', 'artist'), { recursive: true });
    await writeFile(path, PNG);
  });

  afterAll(async () => {
    await h.close();
  });

  it('serves the cached image with content type, ETag and cache-control, and answers 304 on If-None-Match', async () => {
    const response = await fetch(`${h.baseUrl}/artists/${ARTIST_ID}/image`, {
      headers: { authorization: `Bearer ${token}` },
    });
    expect(response.status).toBe(200);
    expect(response.headers.get('content-type')).toBe('image/png');
    expect(response.headers.get('cache-control')).toBe('private, max-age=86400');
    const etag = response.headers.get('etag');
    expect(etag).toBe(`W/"${sha256.slice(0, 16)}"`);
    expect(Buffer.from(await response.arrayBuffer()).equals(PNG)).toBe(true);

    const notModified = await fetch(`${h.baseUrl}/artists/${ARTIST_ID}/image`, {
      headers: { authorization: `Bearer ${token}`, 'if-none-match': etag ?? '' },
    });
    expect(notModified.status).toBe(304);
    expect(notModified.headers.get('etag')).toBe(etag);
    expect((await notModified.arrayBuffer()).byteLength).toBe(0);
  });

  it('answers 404 not_found with reason no_image when the artist, metadata or file is absent', async () => {
    const missing = await call<{ error: { code: string; details?: { reason?: string } } }>(
      h.baseUrl,
      'GET',
      `/artists/${MISSING_ARTIST_ID}/image`,
      { token },
    );
    expect(missing.status).toBe(404);
    expect(missing.body.error.code).toBe('not_found');
    expect(missing.body.error.details?.reason).toBe('no_image');

    const brokenSha = '0'.repeat(64);
    await h.sql`
      UPDATE metadata_enrichments
      SET payload = ${h.sql.json({ image: { contentType: 'image/png', sha256: brokenSha } })}
      WHERE entity_type = 'artist' AND entity_id = ${ARTIST_ID}
    `;
    const fileMissing = await call<{ error: { code: string; details?: { reason?: string } } }>(
      h.baseUrl,
      'GET',
      `/artists/${ARTIST_ID}/image`,
      {
        token,
        headers: { 'if-none-match': `W/"${brokenSha.slice(0, 16)}"` },
      },
    );
    expect(fileMissing.status).toBe(404);
    expect(fileMissing.body.error.code).toBe('not_found');
    expect(fileMissing.body.error.details?.reason).toBe('no_image');

    await h.sql`
      UPDATE metadata_enrichments
      SET payload = ${h.sql.json({ image: { contentType: 'image/svg+xml', sha256 } })}
      WHERE entity_type = 'artist' AND entity_id = ${ARTIST_ID}
    `;
    const badType = await call<{ error: { code: string; details?: { reason?: string } } }>(
      h.baseUrl,
      'GET',
      `/artists/${ARTIST_ID}/image`,
      { token },
    );
    expect(badType.status).toBe(404);
    expect(badType.body.error.details?.reason).toBe('no_image');

    await h.sql`
      UPDATE metadata_enrichments
      SET payload = ${h.sql.json({ image: { contentType: 'image/png', sha256 } })}
      WHERE entity_type = 'artist' AND entity_id = ${ARTIST_ID}
    `;
  });

  it('requires authentication', async () => {
    const response = await call<{ error: { code: string } }>(
      h.baseUrl,
      'GET',
      `/artists/${ARTIST_ID}/image`,
    );
    expect(response.status).toBe(401);
    expect(response.body.error.code).toBe('unauthorized');
  });

  it('answers 404 for a traversal-shaped artist id instead of touching the filesystem', async () => {
    for (const id of [
      'not-a-uuid',
      '..%2F..%2Fetc%2Fpasswd',
      `${ARTIST_ID}%2F..%2F..%2Fetc%2Fpasswd`,
    ]) {
      const response = await call<{ error: { code: string } }>(
        h.baseUrl,
        'GET',
        `/artists/${id}/image`,
        { token },
      );
      expect(response.status, id).toBe(404);
      expect(response.body.error.code, id).toBe('not_found');
    }
  });

  it('writes and serves the image returned by a manual artist refresh', async () => {
    const refreshed = await call<{ image?: { contentType: string; sha256: string } }>(
      h.baseUrl,
      'POST',
      `/artists/${DETAIL_ARTIST_ID}/enrich`,
      { token },
    );
    expect(refreshed.status).toBe(200);
    expect(refreshed.body.image).toEqual({ contentType: 'image/png', sha256 });

    const response = await fetch(`${h.baseUrl}/artists/${DETAIL_ARTIST_ID}/image`, {
      headers: { authorization: `Bearer ${token}` },
    });
    expect(response.status).toBe(200);
    expect(response.headers.get('content-type')).toBe('image/png');
    expect(Buffer.from(await response.arrayBuffer()).equals(PNG)).toBe(true);
  });

});

describe('GET /artists/{artistId}/image rate limit', () => {
  let h: Harness;
  let token: string;
  const sha256 = sha256Hex(PNG);

  beforeAll(async () => {
    h = await createHarness();
    token = (await login(h.baseUrl)).accessToken;
    await h.sql`
      INSERT INTO artists (id, name, name_key, sort_name)
      VALUES (${ARTIST_ID}, 'Aphex Twin', 'aphex twin', 'Aphex Twin')
    `;
    await h.sql`
      INSERT INTO metadata_enrichments
        (entity_type, entity_id, source, musicbrainz_id, payload, fetched_at)
      VALUES (
        'artist', ${ARTIST_ID}, 'musicbrainz', 'f22942d8-1f0c-4c3d-9e2d-1a2b3c4d5e6f',
        ${h.sql.json({ image: { contentType: 'image/png', sha256 } })}, now()
      )
    `;
    const path = join(h.workerCtx.derivedRoot, artistImageRelativePath(sha256, 'image/png'));
    await mkdir(join(h.workerCtx.derivedRoot, 'enrichment', 'artist'), { recursive: true });
    await writeFile(path, PNG);
  });

  afterAll(async () => {
    await h.close();
  });

  it('shares the cover-art 600/min per-account bucket and answers 429 after it', async () => {
    for (let index = 1; index <= 600; index += 1) {
      const response = await fetch(`${h.baseUrl}/artists/${ARTIST_ID}/image`, {
        headers: { authorization: `Bearer ${token}` },
      });
      expect(response.status, `request ${index}`).toBe(200);
      await response.arrayBuffer();
    }
    const limited = await call<{ error: { code: string } }>(
      h.baseUrl,
      'GET',
      `/artists/${ARTIST_ID}/image`,
      { token },
    );
    expect(limited.status).toBe(429);
    expect(limited.body.error.code).toBe('rate_limited');
    expect(Number(limited.headers.get('retry-after'))).toBeGreaterThan(0);
  }, 60_000);
});
