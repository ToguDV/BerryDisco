import { coverMemoryLimit, rememberCover, type CoverEntry } from './cover';

/**
 * The cover cache's memory half is a bounded LRU.
 *
 * Every entry is a base64 data URI (a few hundred kB for a 1200 px cover), so an unbounded map
 * grows with the library: the bug this file pins down is a cache that never forgets. The
 * insertion rule is a pure function over a `Map`, so it is proven here without the network, the
 * filesystem or a rendered screen.
 */

function cover(uri: string | null = 'data:image/jpeg;base64,AAAA'): CoverEntry {
  return { uri, at: 1 };
}

describe('rememberCover', () => {
  it('drops the least recently used cover once the bound is reached', () => {
    const cache = new Map<string, CoverEntry>();

    rememberCover(cache, 'track_1', cover(), 3);
    rememberCover(cache, 'track_2', cover(), 3);
    rememberCover(cache, 'track_3', cover(), 3);
    rememberCover(cache, 'track_4', cover(), 3);

    expect(cache.size).toBe(3);
    expect(cache.has('track_1')).toBe(false);
    expect([...cache.keys()]).toEqual(['track_2', 'track_3', 'track_4']);
  });

  it('moves a re-inserted key to the young end, so a hit is not evicted next', () => {
    const cache = new Map<string, CoverEntry>();
    for (const key of ['a', 'b', 'c']) rememberCover(cache, key, cover(), 3);

    rememberCover(cache, 'a', cover(), 3);
    rememberCover(cache, 'd', cover(), 3);

    // The eviction order is the LRU order: `b` was the youngest of the first three and the
    // oldest after `a` came back.
    expect([...cache.keys()]).toEqual(['c', 'a', 'd']);
    expect(cache.has('a')).toBe(true);
    expect(cache.has('b')).toBe(false);
  });

  it('keeps nothing when the limit is zero rather than growing unbounded', () => {
    const cache = new Map<string, CoverEntry>();

    rememberCover(cache, 'track_1', cover(), 0);

    expect(cache.size).toBe(0);
  });

  it('keeps a "no cover art" answer inside the same bound', () => {
    const cache = new Map<string, CoverEntry>();

    rememberCover(cache, 'track_1', cover(null), 1);
    rememberCover(cache, 'track_2', cover(null), 1);

    expect(cache.size).toBe(1);
    expect(cache.get('track_2')).toEqual(cover(null));
  });

  it('bounds the process-wide cache at coverMemoryLimit by default', () => {
    const cache = new Map<string, CoverEntry>();
    const total = coverMemoryLimit + 8;

    for (let index = 0; index < total; index += 1) rememberCover(cache, `track_${index}`, cover());

    expect(coverMemoryLimit).toBe(32);
    expect(cache.size).toBe(coverMemoryLimit);
    expect(cache.has('track_0')).toBe(false);
    expect(cache.has(`track_${total - 1}`)).toBe(true);
  });
});
