import { describe, expect, it } from 'vitest';
import { decodeStoredEnrichment } from './repository.js';

const PAYLOAD = {
  source: 'musicbrainz',
  musicbrainzId: 'f22942d8-1f0c-4c3d-9e2d-1a2b3c4d5e6f',
  name: 'Aphex Twin',
  sortName: 'Aphex Twin',
  type: 'Person',
  area: 'Cornwall',
  beginDate: '1971-08-18',
  endDate: null,
  disambiguation: null,
  tags: [],
  fetchedAt: '2026-12-14T10:15:00.000Z',
};

describe('decodeStoredEnrichment', () => {
  it('prefers the fetched_at column over the payload timestamp', () => {
    const decoded = decodeStoredEnrichment(
      PAYLOAD,
      '2026-12-15T11:30:00.000Z',
    );
    expect(decoded?.fetchedAt).toBe('2026-12-15T11:30:00.000Z');
  });

  it('falls back to the payload timestamp when the column is missing', () => {
    const decoded = decodeStoredEnrichment(PAYLOAD, null);
    expect(decoded?.fetchedAt).toBe('2026-12-14T10:15:00.000Z');
  });

  it('decodes a payload cached before ADR-0028 without inventing its optional fields', () => {
    const decoded = decodeStoredEnrichment(PAYLOAD, '2026-12-15T11:30:00.000Z') as Record<
      string,
      unknown
    >;
    expect(decoded).toMatchObject({
      source: 'musicbrainz',
      name: 'Aphex Twin',
      tags: [],
      fetchedAt: '2026-12-15T11:30:00.000Z',
    });
    for (const field of [
      'description',
      'wikipediaUrl',
      'aliases',
      'genres',
      'members',
      'links',
      'image',
    ]) {
      expect(Object.hasOwn(decoded, field), field).toBe(false);
    }
  });


  it('sanitises corrupt stored fields, links and images without crashing detail reads', () => {
    const decoded = decodeStoredEnrichment(
      {
        source: 'musicbrainz',
        musicbrainzId: 'f22942d8-1f0c-4c3d-9e2d-1a2b3c4d5e6f',
        name: 'Aphex Twin',
        description: 42,
        tags: 'not-an-array',
        aliases: ['AFX', 7, '', { name: 'bad' }],
        links: [
          { type: 'wikipedia', url: 'javascript:alert(1)' },
          { type: 'credentialed', url: 'https://user:pass@example.com/x' },
          { type: 'discogs', url: 'https://www.discogs.com/artist/1234' },
          { type: 5, url: 'https://example.com/' },
        ],
        image: { contentType: 'image/svg+xml', sha256: 'not-a-digest' },
        lengthMs: -1,
        unknown: 'dropped',
        fetchedAt: '2026-12-14T10:15:00.000Z',
      },
      '2026-12-15T11:30:00.000Z',
    ) as Record<string, unknown>;
    expect(decoded).toEqual({
      source: 'musicbrainz',
      musicbrainzId: 'f22942d8-1f0c-4c3d-9e2d-1a2b3c4d5e6f',
      name: 'Aphex Twin',
      aliases: ['AFX'],
      links: [{ type: 'discogs', url: 'https://www.discogs.com/artist/1234' }],
      fetchedAt: '2026-12-15T11:30:00.000Z',
    });
    expect(
      decodeStoredEnrichment(
        { image: { contentType: 'image/png', sha256: 'a'.repeat(64) } },
        '2026-12-15T11:30:00.000Z',
      ),
    ).toEqual({
      image: { contentType: 'image/png', sha256: 'a'.repeat(64) },
      fetchedAt: '2026-12-15T11:30:00.000Z',
    });
    expect(decodeStoredEnrichment({ unknown: 'x' }, '2026-12-15T11:30:00.000Z')).toBeNull();
  });

  it('preserves fallback provenance fields and drops invalid ones (ADR-0029)', () => {
    const decoded = decodeStoredEnrichment(
      {
        source: 'deezer',
        musicbrainzId: null,
        deezerId: 580,
        name: 'Aphex Twin',
        description: 'Biography',
        descriptionSource: 'wikipedia',
        popularity: { fans: 593452, albums: 43, source: 'deezer' },
        image: { contentType: 'image/jpeg', sha256: 'b'.repeat(64), source: 'deezer' },
        cover: { contentType: 'image/png', sha256: 'c'.repeat(64), source: 'deezer' },
        fetchedAt: '2026-12-14T10:15:00.000Z',
      },
      '2026-12-22T10:00:00.000Z',
    ) as Record<string, unknown>;
    expect(decoded).toMatchObject({
      source: 'deezer',
      musicbrainzId: null,
      deezerId: 580,
      descriptionSource: 'wikipedia',
      popularity: { fans: 593452, albums: 43, source: 'deezer' },
      image: { contentType: 'image/jpeg', sha256: 'b'.repeat(64), source: 'deezer' },
      cover: { contentType: 'image/png', sha256: 'c'.repeat(64), source: 'deezer' },
    });

    const corrupt = decodeStoredEnrichment(
      {
        source: 'lastfm',
        musicbrainzId: 'not-a-uuid',
        deezerId: -4,
        descriptionSource: 'genius',
        popularity: { fans: 'many', albums: 3, source: 'deezer' },
        image: { contentType: 'image/jpeg', sha256: 'd'.repeat(64), source: 'evil' },
        cover: { contentType: 'image/jpeg', sha256: 'e'.repeat(64) },
        fetchedAt: '2026-12-14T10:15:00.000Z',
      },
      '2026-12-22T10:00:00.000Z',
    ) as Record<string, unknown>;
    expect(corrupt).toEqual({
      image: { contentType: 'image/jpeg', sha256: 'd'.repeat(64) },
      fetchedAt: '2026-12-22T10:00:00.000Z',
    });
  });

  it('returns null for malformed, non-object or timestamp-less stored payloads', () => {
    expect(decodeStoredEnrichment(null, '2026-12-15T11:30:00.000Z')).toBeNull();
    expect(decodeStoredEnrichment('not json', '2026-12-15T11:30:00.000Z')).toBeNull();
    expect(decodeStoredEnrichment([], '2026-12-15T11:30:00.000Z')).toBeNull();
    expect(decodeStoredEnrichment({ name: 'No timestamp' }, null)).toBeNull();
  });
});

describe('enrichment attempt retry policy (ADR-0027)', () => {
  it('suppresses a not_found entity for 30 days and an unavailable entity for 15 minutes', async () => {
    const policy = await import('./repository.js');
    expect(policy.ENRICHMENT_NOT_FOUND_RETRY_MS).toBe(30 * 24 * 60 * 60 * 1000);
    expect(policy.ENRICHMENT_UNAVAILABLE_RETRY_MS).toBe(15 * 60 * 1000);
    const now = new Date('2026-12-22T12:00:00.000Z');
    expect(policy.isEnrichmentAttemptFresh('not_found', '2026-11-23T12:00:00.000Z', now)).toBe(true);
    expect(policy.isEnrichmentAttemptFresh('not_found', '2026-11-22T11:59:59.000Z', now)).toBe(false);
    expect(policy.isEnrichmentAttemptFresh('unavailable', '2026-12-22T11:45:01.000Z', now)).toBe(true);
    expect(policy.isEnrichmentAttemptFresh('unavailable', '2026-12-22T11:44:59.000Z', now)).toBe(false);
  });
});
