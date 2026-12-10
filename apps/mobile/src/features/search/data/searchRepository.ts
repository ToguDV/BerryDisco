/**
 * `GET /search` over the shared API client.
 *
 * The generated wire types stop here: the screen sees `Track`, `Album` and `Artist` from the
 * library feature, mapped by the same `wireMappers` the browse screens use, so a search result
 * and a browsed row cannot drift.
 *
 * One request asks for all three groups with no cursor; a "load more" in one group re-asks the
 * same query with `types` restricted to that group and the cursor it was given — which is the
 * only shape the contract accepts (`API.md` §8.5).
 */

import type { ApiClient } from '@/api/client';
import type { components } from '@/api/schema.g';
import { api } from '@/core/services';

import {
  albumFromWire,
  artistFromWire,
  trackFromWire,
  type WireAlbum,
  type WireArtist,
  type WireTrack,
} from '@/features/library/data/wireMappers';
import {
  SEARCH_TYPES,
  searchPageSize,
  type SearchResults,
  type SearchType,
} from '../domain/searchResults';

type WireSearchResults = components['schemas']['SearchResults'];

/**
 * A response as it may actually arrive. The mapper below reads it loosely — an array of partial
 * entities, a cursor map with missing keys — because a proxy, an older build or a truncated body
 * is a shape the client has to survive (`wireMappers.ts` does the same for one entity).
 */
export type SearchWireInput = {
  query?: unknown;
  nextCursors?: Partial<Record<SearchType, unknown>> | null;
  tracks?: readonly unknown[] | null;
  albums?: readonly unknown[] | null;
  artists?: readonly unknown[] | null;
};

export type SearchRequest = {
  query: string;
  /** Defaults to every group; a continuation names exactly one. */
  types?: readonly SearchType[];
  cursor?: string | null;
  limit?: number;
};

export type SearchRepository = {
  search(request: SearchRequest): Promise<SearchResults>;
};

export class ApiSearchRepository implements SearchRepository {
  constructor(private readonly apiClient: ApiClient = api) {}

  async search(request: SearchRequest): Promise<SearchResults> {
    const types = request.types ?? SEARCH_TYPES;
    const page = await this.apiClient.request<WireSearchResults>('/search', {
      query: {
        q: request.query,
        types: types.join(','),
        limit: request.limit ?? searchPageSize,
        cursor: request.cursor ?? undefined,
      },
    });
    return searchResultsFromWire(page, types);
  }
}

/**
 * Loose read of the response. `nextCursors` is additive, so an older server omits it: a group
 * without a cursor is the last page, never a reason to fail.
 */
export function searchResultsFromWire(
  page: SearchWireInput | null | undefined,
  types: readonly SearchType[] = SEARCH_TYPES,
): SearchResults {
  const cursors = page?.nextCursors ?? {};
  const groups = {} as Record<SearchType, SearchResults['groups'][SearchType]>;
  for (const type of SEARCH_TYPES) {
    const cursor = cursors[type];
    groups[type] = {
      type,
      nextCursor: typeof cursor === 'string' && cursor.length > 0 ? cursor : null,
    };
  }
  const requested = new Set(types);
  return {
    query: typeof page?.query === 'string' ? page.query : '',
    tracks: requested.has('tracks') ? (page?.tracks ?? []).map((entry) => trackFromWire(entry as WireTrack)) : [],
    albums: requested.has('albums') ? (page?.albums ?? []).map((entry) => albumFromWire(entry as WireAlbum)) : [],
    artists: requested.has('artists')
      ? (page?.artists ?? []).map((entry) => artistFromWire(entry as WireArtist))
      : [],
    groups,
  };
}

/** The app's instance; screens accept a repository by prop for tests. */
export const searchRepository: SearchRepository = new ApiSearchRepository(api);
