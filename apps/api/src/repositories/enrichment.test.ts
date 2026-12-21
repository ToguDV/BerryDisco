import { describe, expect, it } from 'vitest';
import { decodeStoredEnrichment } from './enrichment.js';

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
});
