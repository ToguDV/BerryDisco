/**
 * The library's read-only repository over the shared API client.
 *
 * The generated wire types stay in this file (plus `wireMappers`): nothing above `data/` imports
 * `@/api/schema.g`, so a contract change surfaces as a compile error here and nowhere else.
 *
 * Rules carried over from the Flutter client:
 *
 * * every cursor page is `limit=50`; filters and `sort` are sent only when set, because the
 *   contract treats an empty string as a value and a cursor is bound to the query that made it
 *   (`API.md` §4/§8);
 * * an unknown `codec` filter is dropped, not an error: a filter that cannot apply must not
 *   empty the list (AC-03);
 * * `genres` never invents a `total`; the contract has none;
 * * failures are thrown as `ApiFailure` — the repository never returns a half-mapped page.
 */

import type { ApiClient } from '@/api/client';
import type { components } from '@/api/schema.g';
import { apiConfig } from '@/core/config/apiConfig';
import { api } from '@/core/services';
import { uuidv7 } from '@/core/uuid';

import type { Album, Artist, Genre, Track } from '../domain/entities';
import type { Paged } from '../domain/paged';
import type { TrackQuery } from '../domain/queries';
import {
  albumFromWire,
  artistFromWire,
  genreFromWire,
  trackFromWire,
  type WireTrack,
  type WireAlbum,
  type WireArtist,
} from './wireMappers';

export type LibraryRepository = {
  tracks(query: TrackQuery, cursor?: string | null): Promise<Paged<Track>>;
  track(id: string): Promise<Track>;
  /**
   * `POST /tracks/delete`: one selection is one request and one `Idempotency-Key` (API.md §8.2).
   * `deleteFiles` unlinks the audio files too and is irreversible. Ids the server no longer had
   * come back in `missing` — a stale cache is not an error (ADR-0007).
   */
  deleteTracks(trackIds: readonly string[], deleteFiles: boolean): Promise<TrackRemoval>;
  albums(cursor?: string | null): Promise<Paged<Album>>;
  /** Albums credited to one artist (`GET /albums?artistId=`). */
  albumsByArtist(artistId: string, cursor?: string | null): Promise<Paged<Album>>;
  album(id: string): Promise<Album>;
  artists(cursor?: string | null): Promise<Paged<Artist>>;
  artist(id: string): Promise<Artist>;
  genres(cursor?: string | null): Promise<Paged<Genre>>;
};

export type TrackRemoval = { deleted: string[]; missing: string[] };

type TrackPageWire = components['schemas']['Paginated_track'];
type AlbumPageWire = components['schemas']['Paginated_album'];
type ArtistPageWire = components['schemas']['Paginated_artist'];
type GenrePageWire = components['schemas']['Paginated_genre'];

/** The contract's closed codec enum; anything else is a filter that does not apply. */
const CODECS: readonly WireTrack['codec'][] = [
  'flac',
  'mp3',
  'aac',
  'alac',
  'vorbis',
  'opus',
  'pcm',
  'aiff',
  'wma',
  'ape',
  'dsd',
  'unknown',
];

export function knownCodec(value: string | undefined): WireTrack['codec'] | undefined {
  if (value === undefined) return undefined;
  return CODECS.find((codec) => codec === value);
}

export class LibraryApiRepository implements LibraryRepository {
  constructor(private readonly apiClient: ApiClient = api) {}

  async tracks(query: TrackQuery, cursor: string | null = null): Promise<Paged<Track>> {
    const page = await this.apiClient.request<TrackPageWire>('/tracks', {
      query: {
        limit: apiConfig.tracksPageSize,
        cursor,
        sort: query.sort,
        albumId: query.albumId,
        artistId: query.artistId,
        albumArtistId: query.albumArtistId,
        genreId: query.genreId,
        codec: knownCodec(query.codec),
      },
    });
    return {
      items: (page.items ?? []).map(trackFromWire),
      nextCursor: page.nextCursor ?? null,
    };
  }

  async track(id: string): Promise<Track> {
    const track = await this.apiClient.request<WireTrack>(`/tracks/${id}`);
    return trackFromWire(track);
  }

  async deleteTracks(trackIds: readonly string[], deleteFiles: boolean): Promise<TrackRemoval> {
    const result = await this.apiClient.request<components['schemas']['TracksDeleteResult']>(
      '/tracks/delete',
      {
        method: 'POST',
        headers: { 'Idempotency-Key': uuidv7() },
        body: { trackIds: [...trackIds], deleteFiles },
      },
    );
    return { deleted: result.deleted ?? [], missing: result.missing ?? [] };
  }

  async albums(cursor: string | null = null): Promise<Paged<Album>> {
    const page = await this.apiClient.request<AlbumPageWire>('/albums', {
      query: { limit: apiConfig.browsePageSize, cursor },
    });
    return this.albumPage(page);
  }

  async albumsByArtist(artistId: string, cursor: string | null = null): Promise<Paged<Album>> {
    const page = await this.apiClient.request<AlbumPageWire>('/albums', {
      query: { limit: apiConfig.browsePageSize, cursor, artistId },
    });
    return this.albumPage(page);
  }

  async album(id: string): Promise<Album> {
    const album = await this.apiClient.request<WireAlbum>(`/albums/${id}`);
    return albumFromWire(album);
  }

  async artists(cursor: string | null = null): Promise<Paged<Artist>> {
    const page = await this.apiClient.request<ArtistPageWire>('/artists', {
      query: { limit: apiConfig.browsePageSize, cursor },
    });
    return {
      items: (page.items ?? []).map(artistFromWire),
      nextCursor: page.nextCursor ?? null,
      total: page.total ?? null,
    };
  }

  async artist(id: string): Promise<Artist> {
    const artist = await this.apiClient.request<WireArtist>(`/artists/${id}`);
    return artistFromWire(artist);
  }

  async genres(cursor: string | null = null): Promise<Paged<Genre>> {
    const page = await this.apiClient.request<GenrePageWire>('/genres', {
      query: { limit: apiConfig.browsePageSize, cursor },
    });
    // The contract has no `total` for genres; inventing one would be a second source of truth.
    return {
      items: (page.items ?? []).map(genreFromWire),
      nextCursor: page.nextCursor ?? null,
    };
  }

  private albumPage(page: AlbumPageWire): Paged<Album> {
    return {
      items: (page.items ?? []).map(albumFromWire),
      nextCursor: page.nextCursor ?? null,
      total: page.total ?? null,
    };
  }
}

/** The library data layer, wired to the app's single client. Screens accept it by prop for tests. */
export const libraryRepository: LibraryRepository = new LibraryApiRepository(api);
