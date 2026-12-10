/**
 * What `GET /search` answers, as the screen consumes it.
 *
 * The contract returns one array per entity plus one opaque cursor per group (`API.md` §8.5,
 * `SearchResults`). Two rules are enforced here rather than in the screen:
 *
 * 1. **A group that the server did not return is empty.** `types=tracks` answers `albums: []`,
 *    and a server that omits the key entirely is the same answer, not a crash (AC-03).
 * 2. **The cursor belongs to its group.** A cursor is accepted only together with the single
 *    `type` it was issued for, so a continuation never mixes a track page into an album page
 *    (`API.md` §8.5). This module therefore exposes one group at a time, never three cursors.
 */

import type { Album, Artist, Track } from '@/features/library/domain/entities';

/** The three entity kinds the endpoint searches. */
export type SearchType = 'tracks' | 'albums' | 'artists';

export const SEARCH_TYPES: readonly SearchType[] = ['tracks', 'albums', 'artists'];

/** Below three characters the trigram index is noise; the field stays quiet (DESIGN.md §4.20). */
export const searchMinQueryLength = 2;

/** The contract's per-group cap; the client asks for the maximum (`LimitSearch`). */
export const searchPageSize = 50;

export type SearchGroup = {
  type: SearchType;
  /** The opaque cursor for the next page of this group, or null at the end. */
  nextCursor: string | null;
};

export type SearchResults = {
  /** Echo of the normalised query the server ranked (`NFKC`, lower-cased, collapsed). */
  query: string;
  tracks: readonly Track[];
  albums: readonly Album[];
  artists: readonly Artist[];
  groups: Readonly<Record<SearchType, SearchGroup>>;
};

/**
 * NFKC, lower-cased and whitespace-collapsed: the same normalisation the server echoes, so the
 * TanStack key of a query is stable while the user types `Xtal ` or `xtal`.
 */
export function normaliseSearchQuery(raw: string): string {
  return raw.normalize('NFKC').toLowerCase().replace(/\s+/g, ' ').trim();
}

/** Whether a query is worth a request: two characters after normalisation. */
export function isSearchable(raw: string): boolean {
  return normaliseSearchQuery(raw).length >= searchMinQueryLength;
}
