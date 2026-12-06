/**
 * The library's ordering and paging rules, ported from `library_domain_test.dart`.
 *
 * `Paged.append` is the client's merge rule (ADR-0007): the server's order wins, the first copy
 * of an id wins, and a page that omits `total` does not erase the one already known.
 */

import { appendPage, emptyPage } from '../domain/paged';
import { orderAlbumTracks } from '../domain/ordering';
import { makeTrack } from '../data/testFixtures';
import { foldPages, isNearEnd } from './pagedMerge';

describe('orderAlbumTracks', () => {
  it('orders by disc, then track number', () => {
    const ordered = orderAlbumTracks([
      makeTrack({ id: 'c', discNo: 2, trackNo: 1 }),
      makeTrack({ id: 'b', discNo: 1, trackNo: 2 }),
      makeTrack({ id: 'a', discNo: 1, trackNo: 1 }),
    ]);
    expect(ordered.map((track) => track.id)).toEqual(['a', 'b', 'c']);
  });

  it('sorts unknown numbers last, not first', () => {
    const ordered = orderAlbumTracks([
      makeTrack({ id: 'unknown', trackNo: 0 }),
      makeTrack({ id: 'known', trackNo: 3 }),
    ]);
    expect(ordered.map((track) => track.id)).toEqual(['known', 'unknown']);
  });

  it('falls back to title then id', () => {
    const ordered = orderAlbumTracks([
      makeTrack({ id: 'b', title: 'Beta' }),
      makeTrack({ id: 'a', title: 'Alpha' }),
      makeTrack({ id: 'a2', title: 'Alpha' }),
    ]);
    expect(ordered.map((track) => track.id)).toEqual(['a', 'a2', 'b']);
  });
});

describe('page merging', () => {
  const idOf = (track: { id: string }): string => track.id;

  it('keeps server order and drops an id already present', () => {
    const first = {
      items: [makeTrack({ id: 'a' }), makeTrack({ id: 'b' })],
      nextCursor: 'cursor-1',
    };
    const second = {
      items: [makeTrack({ id: 'b' }), makeTrack({ id: 'c' })],
      nextCursor: null,
    };

    const merged = appendPage(first, second, idOf);

    expect(merged.items.map((track) => track.id)).toEqual(['a', 'b', 'c']);
    expect(merged.nextCursor).toBeNull();
  });

  it('carries the total through when the next page omits it', () => {
    const merged = appendPage(
      { items: [makeTrack({ id: 'a' })], nextCursor: 'c1', total: 42 },
      { items: [], nextCursor: null },
      idOf,
    );
    expect(merged.total).toBe(42);
  });

  it('folds the fetched pages into one list, first occurrence winning', () => {
    const folded = foldPages(
      [
        { items: [makeTrack({ id: 't1' }), makeTrack({ id: 't2' })], nextCursor: 'c1' },
        { items: [makeTrack({ id: 't2', title: 'Repeated' }), makeTrack({ id: 't3' })], nextCursor: null },
      ],
      idOf,
    );
    expect(folded.items.map((track) => track.id)).toEqual(['t1', 't2', 't3']);
    expect(folded.items[1]?.title).toBe('Xtal');
    expect(folded.nextCursor).toBeNull();
  });

  it('is empty, not undefined, when no page has loaded', () => {
    expect(foldPages([], idOf)).toEqual(emptyPage());
  });
});

describe('scroll prefetch', () => {
  it('asks for the next page within 600 px of the end', () => {
    const metrics = { contentHeight: 2000, viewportHeight: 800, offsetY: 0 };
    expect(isNearEnd({ ...metrics, offsetY: 601 }, 600)).toBe(true);
    expect(isNearEnd({ ...metrics, offsetY: 600 }, 600)).toBe(false);
  });
});
