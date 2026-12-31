/**
 * AUTO-GENERATED from docs/api/openapi.yaml. Do not edit by hand.
 * Regenerate with: pnpm contract:types
 */

/** The server prefix from the document's `servers` block; every template below starts with it. */
export const API_PREFIX = '/api/v1';

/** Every `operationId` in `docs/api/openapi.yaml`, mapped to its path template, server prefix included. */
export const API_PATHS = {
  addPlaylistItems: '/api/v1/playlists/{playlistId}/items',
  applyLibraryOrganise: '/api/v1/library/organise/apply',
  cancelSoulseekDownload: '/api/v1/soulseek/downloads/{downloadId}/cancel',
  cancelUpload: '/api/v1/uploads/{uploadId}',
  completeUpload: '/api/v1/uploads/{uploadId}/complete',
  confirmSoulseekDownload: '/api/v1/soulseek/downloads/{downloadId}/confirm',
  createImport: '/api/v1/imports',
  createPlaylist: '/api/v1/playlists',
  createSoulseekDownload: '/api/v1/soulseek/downloads',
  deletePlaylist: '/api/v1/playlists/{playlistId}',
  deleteTrack: '/api/v1/tracks/{trackId}',
  deleteTracks: '/api/v1/tracks/delete',
  downloadTrack: '/api/v1/tracks/{trackId}/download',
  enrichAlbum: '/api/v1/albums/{albumId}/enrich',
  enrichArtist: '/api/v1/artists/{artistId}/enrich',
  enrichTrack: '/api/v1/tracks/{trackId}/enrich',
  getAlbum: '/api/v1/albums/{albumId}',
  getAlbumCover: '/api/v1/albums/{albumId}/cover',
  getAlbumStats: '/api/v1/server/stats/albums',
  getArtist: '/api/v1/artists/{artistId}',
  getArtistImage: '/api/v1/artists/{artistId}/image',
  getArtistStats: '/api/v1/server/stats/artists',
  getCurrentUser: '/api/v1/auth/me',
  getDiscoveryMix: '/api/v1/recommendations/discovery',
  getForgottenFavourites: '/api/v1/recommendations/forgotten',
  getHealth: '/api/v1/health',
  getImport: '/api/v1/imports/{importId}',
  getPlaybackResume: '/api/v1/server/playback',
  getPlaylist: '/api/v1/playlists/{playlistId}',
  getReadiness: '/api/v1/health/ready',
  getRelatedArtists: '/api/v1/artists/{artistId}/related',
  getServerInfo: '/api/v1/server/info',
  getServerStats: '/api/v1/server/stats',
  getSoulseekDownload: '/api/v1/soulseek/downloads/{downloadId}',
  getSoulseekSearch: '/api/v1/soulseek/searches/{searchId}',
  getTrack: '/api/v1/tracks/{trackId}',
  getTrackCover: '/api/v1/tracks/{trackId}/cover',
  getTrackLyrics: '/api/v1/tracks/{trackId}/lyrics',
  getTrackStats: '/api/v1/server/stats/tracks',
  getUpload: '/api/v1/uploads/{uploadId}',
  getYearInReviewStats: '/api/v1/server/stats/year-in-review',
  headTrackStream: '/api/v1/tracks/{trackId}/stream',
  initUpload: '/api/v1/uploads',
  listAlbums: '/api/v1/albums',
  listArtists: '/api/v1/artists',
  listCollectionTracks: '/api/v1/collections/{collectionId}/tracks',
  listCollections: '/api/v1/collections',
  listGenres: '/api/v1/genres',
  listImports: '/api/v1/imports',
  listPlaylistItems: '/api/v1/playlists/{playlistId}/items',
  listPlaylists: '/api/v1/playlists',
  listSoulseekDownloads: '/api/v1/soulseek/downloads',
  listTracks: '/api/v1/tracks',
  login: '/api/v1/auth/login',
  logout: '/api/v1/auth/logout',
  patchGenre: '/api/v1/genres/{genreId}',
  patchPlaylist: '/api/v1/playlists/{playlistId}',
  patchTrack: '/api/v1/tracks/{trackId}',
  planLibraryOrganise: '/api/v1/library/organise/plan',
  recordPlaybackEvent: '/api/v1/playback/events',
  refreshToken: '/api/v1/auth/refresh',
  refreshTrackLyrics: '/api/v1/tracks/{trackId}/lyrics/refresh',
  removePlaylistItem: '/api/v1/playlists/{playlistId}/items/{itemId}',
  replacePlaylistItems: '/api/v1/playlists/{playlistId}/items',
  replayPlaylistMutations: '/api/v1/playlists/mutations',
  retrySoulseekDownload: '/api/v1/soulseek/downloads/{downloadId}/retry',
  searchLibrary: '/api/v1/search',
  startRadio: '/api/v1/recommendations/radio',
  startSoulseekSearch: '/api/v1/soulseek/searches',
  streamTrack: '/api/v1/tracks/{trackId}/stream',
  uploadChunk: '/api/v1/uploads/{uploadId}/chunks/{index}',
} as const;

export type OperationId = keyof typeof API_PATHS;
export type ApiPathTemplate<Id extends OperationId> = (typeof API_PATHS)[Id];

/** The `{name}` placeholders of a template, as a union of names. */
export type PathParamNames<T extends string> = T extends `${string}{${infer Name}}${infer Rest}`
  ? Name | PathParamNames<Rest>
  : never;

export type PathParamsFor<Id extends OperationId> = {
  [Name in PathParamNames<ApiPathTemplate<Id>>]: string | number;
};

/** `true` when calling `apiPath` for this operation requires a `params` argument. */
export type NeedsPathParams<Id extends OperationId> = [PathParamNames<ApiPathTemplate<Id>>] extends [never] ? false : true;

/** The trailing arguments `apiPath` takes: none, or exactly one `params` object. */
export type PathArgs<Id extends OperationId> = NeedsPathParams<Id> extends true
  ? [params: PathParamsFor<Id>]
  : [];

/**
 * The URL for a documented operation, with `{param}` substituted and encoded.
 *
 * This is the only place a BerryDisco API URL is built, so a route the document does not have
 * cannot be requested: the operation id is a union of the generated keys, and a missing path
 * parameter throws instead of producing `/uploads//chunks/0`.
 */
export function apiPath<Id extends OperationId>(operation: Id, ...args: PathArgs<Id>): string {
  return apiPathFor(operation, (args as [Record<string, string | number>?])[0] ?? {});
}

/**
 * `apiPath` for a caller that knows the operation only as a runtime value (the renderer's path,
 * matched by `resolveApiPath`). Still refuses anything that is not a documented operation id.
 */
export function apiPathFor(operation: OperationId, params: Record<string, string | number> = {}): string {
  const template: string = API_PATHS[operation];
  const path = template.replace(/\{([^}]+)\}/g, (_match, name: string) => {
    const value = params[name];
    if (value === undefined || value === null || value === '') {
      throw new TypeError(`${operation} needs the path parameter ${name}`);
    }
    return encodeURIComponent(String(value));
  });
  if (path.includes('{')) throw new TypeError(`${operation} left a path parameter unsubstituted`);
  return path;
}

export type QueryValues = Record<string, string | number | boolean | null | undefined>;

/** `?a=1&b=2`, encoded, or the empty string. Query encoding lives here for the same reason. */
export function apiQuery(values: QueryValues): string {
  const search = new URLSearchParams();
  for (const [key, value] of Object.entries(values)) {
    if (value === undefined || value === null || value === '') continue;
    search.set(key, String(value));
  }
  const encoded = search.toString();
  return encoded ? `?${encoded}` : '';
}

export interface ResolvedApiPath {
  operation: OperationId;
  params: Record<string, string>;
  /** The query string as received, `?` included, or the empty string. */
  search: string;
}

const SEGMENTS: ReadonlyArray<{ operation: OperationId; segments: string[] }> = (
  Object.keys(API_PATHS) as OperationId[]
).map((operation) => ({ operation, segments: API_PATHS[operation].split('/') }));

function matchSegments(parts: string[]): { operation: OperationId; params: Record<string, string> } | null {
  for (const { operation, segments } of SEGMENTS) {
    if (segments.length !== parts.length) continue;
    const params: Record<string, string> = {};
    let matches = true;
    for (let index = 0; index < segments.length; index += 1) {
      const template = segments[index] as string;
      const actual = parts[index] as string;
      if (template.startsWith('{') && template.endsWith('}')) {
        if (actual === '') {
          matches = false;
          break;
        }
        try {
          params[template.slice(1, -1)] = decodeURIComponent(actual);
        } catch {
          matches = false;
          break;
        }
        continue;
      }
      if (template !== actual) {
        matches = false;
        break;
      }
    }
    if (matches) return { operation, params };
  }
  return null;
}

/**
 * The reverse direction, for the one caller that receives a path as a string (the renderer's
 * `api.request` over IPC): matches a concrete path against the templates and returns the
 * operation plus its decoded parameters, or `null` when the document has no such route.
 *
 * Both spellings are accepted, because the renderer builds its URLs relative to the API base
 * (`/tracks?limit=100`) while the document's templates carry the server prefix
 * (``${API_PREFIX}/tracks``). Only the first form was matched at first, so every library read came
 * back `not_found` from `ipc.ts` and the window stayed empty and "offline" — the desktop E2E
 * journeys caught it, and `api-paths.test.ts` now pins both spellings.
 */
export function resolveApiPath(path: string): ResolvedApiPath | null {
  if (!path.startsWith('/')) return null;
  const queryStart = path.indexOf('?');
  const pathname = queryStart === -1 ? path : path.slice(0, queryStart);
  const search = queryStart === -1 ? '' : path.slice(queryStart);

  const direct = matchSegments(pathname.split('/'));
  if (direct) return { ...direct, search };

  const withPrefix = API_PREFIX + (pathname === '/' ? '' : pathname);
  const prefixed = withPrefix === pathname ? null : matchSegments(withPrefix.split('/'));
  return prefixed ? { ...prefixed, search } : null;
}
