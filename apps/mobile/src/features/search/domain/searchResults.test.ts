/**
 * The search contract boundary: what a response means, and when a query is worth sending.
 */

import { makeAlbum, makeArtist, makeTrack } from '@/features/library/data/testFixtures';

import { searchResultsFromWire, type SearchWireInput } from '../data/searchRepository';
import {
  isSearchable,
  normaliseSearchQuery,
  searchMinQueryLength,
} from './searchResults';

describe('normaliseSearchQuery', () => {
  it('folds case and collapses whitespace so two spellings share one cache entry', () => {
    expect(normaliseSearchQuery('  Aphex   Twin ')).toBe('aphex twin');
    expect(normaliseSearchQuery('XTAL')).toBe('xtal');
  });

  it('normalises accents the same way the server echoes them', () => {
    expect(normaliseSearchQuery('Sigur Rós')).toBe('sigur rós'.normalize('NFKC'));
  });
});

describe('isSearchable', () => {
  it('refuses one character and accepts two', () => {
    expect(isSearchable('a')).toBe(false);
    expect(isSearchable(' a ')).toBe(false);
    expect(isSearchable('xt')).toBe(true);
    expect(searchMinQueryLength).toBe(2);
  });
});

describe('searchResultsFromWire', () => {
  const wire = {
    query: 'xtal',
    nextCursors: { tracks: 'cursor-tracks', albums: null, artists: 'cursor-artists' },
    tracks: [makeTrack({ id: 't1', title: 'Xtal' })],
    albums: [makeAlbum({ id: 'a1', title: 'SAW 85-92' })],
    artists: [makeArtist({ id: 'ar1', name: 'Aphex Twin' })],
  };

  it('maps each group onto the library entities and keeps one cursor per group', () => {
    const results = searchResultsFromWire(wire as SearchWireInput);

    expect(results.query).toBe('xtal');
    expect(results.tracks[0]).toMatchObject({ id: 't1', title: 'Xtal' });
    expect(results.albums[0]).toMatchObject({ id: 'a1', title: 'SAW 85-92' });
    expect(results.artists[0]).toMatchObject({ id: 'ar1', name: 'Aphex Twin' });
    expect(results.groups.tracks.nextCursor).toBe('cursor-tracks');
    expect(results.groups.albums.nextCursor).toBeNull();
    expect(results.groups.artists.nextCursor).toBe('cursor-artists');
  });

  it('reads a group the server did not return as empty, not as a failure', () => {
    const results = searchResultsFromWire({ query: 'xtal', tracks: wire.tracks }, ['tracks']);

    expect(results.tracks).toHaveLength(1);
    expect(results.albums).toEqual([]);
    expect(results.artists).toEqual([]);
  });

  it('treats a missing nextCursors (an older server) as the last page', () => {
    const results = searchResultsFromWire({ query: 'xtal', tracks: wire.tracks });

    expect(results.groups.tracks.nextCursor).toBeNull();
    expect(results.groups.albums.nextCursor).toBeNull();
  });

  it('tolerates a response with no query echo', () => {
    expect(searchResultsFromWire(null).query).toBe('');
  });
});
