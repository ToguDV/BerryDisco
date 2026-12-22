import type {
  AlbumEnrichment,
  ArtistEnrichment,
  TrackEnrichment,
} from '@berrydisco/contracts';
import {
  EnrichmentNotFoundError,
  EnrichmentUnavailableError,
  type SafeEnrichmentHttpClient,
} from './musicbrainz.js';
import { matchNames, normalizeMatchText } from './normalize.js';

/**
 * Deezer public API fallback (ADR-0029).
 *
 * No API key is used. Responses are validated at the boundary like MusicBrainz rows, and a
 * result is accepted only when its normalised name/title equals the stored one; homonyms and
 * fuzzy matches are rejected. Only search and album-detail JSON are fetched here; images are
 * downloaded by the caller after re-checking `cdn-images.dzcdn.net`.
 */

export const DEEZER_SEARCH_LIMIT = 25;
export const DEEZER_MAX_GENRES = 20;

function asRecord(value: unknown): Record<string, unknown> {
  if (value !== null && typeof value === 'object' && !Array.isArray(value)) {
    return value as Record<string, unknown>;
  }
  throw new EnrichmentUnavailableError('invalid_response');
}

function asOptionalRecord(value: unknown): Record<string, unknown> | undefined {
  if (value !== null && typeof value === 'object' && !Array.isArray(value)) {
    return value as Record<string, unknown>;
  }
  return undefined;
}

function positiveInt(value: unknown): number | null {
  return typeof value === 'number' && Number.isSafeInteger(value) && value >= 1 ? value : null;
}

function nonNegativeInt(value: unknown): number | null {
  return typeof value === 'number' && Number.isSafeInteger(value) && value >= 0 ? value : null;
}

function requiredId(record: Record<string, unknown>): number {
  const id = positiveInt(record.id);
  if (id === null) throw new EnrichmentUnavailableError('invalid_response');
  return id;
}

function requiredString(value: unknown): string {
  if (typeof value !== 'string' || value.length === 0 || value.length > 2048) {
    throw new EnrichmentUnavailableError('invalid_response');
  }
  return value;
}

function optionalString(value: unknown, maxLength = 2048): string | null {
  if (typeof value !== 'string') return null;
  const trimmed = value.trim();
  if (trimmed.length === 0 || trimmed.length > maxLength) return null;
  return trimmed;
}

function escapeFieldValue(value: string): string {
  return value.replace(/([\\"])/g, '\\$1');
}

function fieldQuery(field: string, value: string): string {
  return `${field}:"${escapeFieldValue(value)}"`;
}

export function buildDeezerArtistSearchUrl(name: string): URL {
  const url = new URL('https://api.deezer.com/search/artist');
  url.searchParams.set('q', name);
  url.searchParams.set('limit', String(DEEZER_SEARCH_LIMIT));
  return url;
}

export function buildDeezerAlbumSearchUrl(title: string, artist: string): URL {
  const url = new URL('https://api.deezer.com/search/album');
  url.searchParams.set('q', `${fieldQuery('artist', artist)} ${fieldQuery('album', title)}`);
  url.searchParams.set('limit', String(DEEZER_SEARCH_LIMIT));
  return url;
}

export function buildDeezerTrackSearchUrl(title: string, artist: string): URL {
  const url = new URL('https://api.deezer.com/search/track');
  url.searchParams.set('q', `${fieldQuery('artist', artist)} ${fieldQuery('track', title)}`);
  url.searchParams.set('limit', String(DEEZER_SEARCH_LIMIT));
  return url;
}

export function buildDeezerAlbumDetailUrl(id: number): URL {
  return new URL(`https://api.deezer.com/album/${id}`);
}

export function deezerArtistLink(id: number): string {
  return `https://www.deezer.com/artist/${id}`;
}

export function deezerAlbumLink(id: number): string {
  return `https://www.deezer.com/album/${id}`;
}

/** Exact-host validation for Deezer image CDN URLs. */
export function resolveDeezerImageUrl(value: unknown): URL | null {
  if (typeof value !== 'string' || value.trim() === '') return null;
  let url: URL;
  try {
    url = new URL(value.trim());
  } catch {
    return null;
  }
  if (url.protocol !== 'https:') return null;
  if (url.username !== '' || url.password !== '') return null;
  if (url.port !== '' && url.port !== '443') return null;
  if (url.hostname.toLowerCase() !== 'cdn-images.dzcdn.net') return null;
  if (!url.pathname.startsWith('/') || url.pathname === '/') return null;
  return url;
}

function parseSearchData(payload: unknown): Record<string, unknown>[] {
  const record = asRecord(payload);
  if (record.error !== undefined) throw new EnrichmentUnavailableError('http_error');
  if (!Array.isArray(record.data)) throw new EnrichmentUnavailableError('invalid_response');
  return record.data
    .map((entry) => asOptionalRecord(entry))
    .filter((entry): entry is Record<string, unknown> => entry !== undefined);
}

export function findDeezerArtistMatch(payload: unknown, name: string): Record<string, unknown> {
  const wanted = normalizeMatchText(name);
  if (wanted.length === 0) throw new EnrichmentNotFoundError('No Deezer match was found.');
  for (const item of parseSearchData(payload)) {
    if (item.type !== undefined && item.type !== 'artist') continue;
    if (typeof item.name !== 'string' || !matchNames(item.name, name)) continue;
    if (positiveInt(item.id) === null) continue;
    return item;
  }
  throw new EnrichmentNotFoundError('No Deezer match was found.');
}

export function findDeezerAlbumMatch(
  payload: unknown,
  title: string,
  artist: string,
): Record<string, unknown> {
  const wantedTitle = normalizeMatchText(title);
  const wantedArtist = normalizeMatchText(artist);
  if (wantedTitle.length === 0 || wantedArtist.length === 0) {
    throw new EnrichmentNotFoundError('No Deezer match was found.');
  }
  for (const item of parseSearchData(payload)) {
    if (item.type !== undefined && item.type !== 'album') continue;
    if (typeof item.title !== 'string' || !matchNames(item.title, title)) continue;
    const itemArtist = asOptionalRecord(item.artist);
    if (typeof itemArtist?.name !== 'string' || !matchNames(itemArtist.name, artist)) continue;
    if (positiveInt(item.id) === null) continue;
    return item;
  }
  throw new EnrichmentNotFoundError('No Deezer match was found.');
}

export function findDeezerTrackMatch(
  payload: unknown,
  title: string,
  artist: string,
): Record<string, unknown> {
  const wantedTitle = normalizeMatchText(title);
  const wantedArtist = normalizeMatchText(artist);
  if (wantedTitle.length === 0 || wantedArtist.length === 0) {
    throw new EnrichmentNotFoundError('No Deezer match was found.');
  }
  for (const item of parseSearchData(payload)) {
    if (item.type !== undefined && item.type !== 'track') continue;
    if (typeof item.title !== 'string' || !matchNames(item.title, title)) continue;
    const itemArtist = asOptionalRecord(item.artist);
    if (typeof itemArtist?.name !== 'string' || !matchNames(itemArtist.name, artist)) continue;
    if (positiveInt(item.id) === null) continue;
    return item;
  }
  throw new EnrichmentNotFoundError('No Deezer match was found.');
}

export async function lookupDeezerArtist(
  client: SafeEnrichmentHttpClient,
  name: string,
): Promise<Record<string, unknown>> {
  return findDeezerArtistMatch(await client.fetchJson(buildDeezerArtistSearchUrl(name)), name);
}

export async function lookupDeezerAlbum(
  client: SafeEnrichmentHttpClient,
  title: string,
  artist: string,
): Promise<Record<string, unknown>> {
  return findDeezerAlbumMatch(
    await client.fetchJson(buildDeezerAlbumSearchUrl(title, artist)),
    title,
    artist,
  );
}

export async function lookupDeezerTrack(
  client: SafeEnrichmentHttpClient,
  title: string,
  artist: string,
): Promise<Record<string, unknown>> {
  return findDeezerTrackMatch(
    await client.fetchJson(buildDeezerTrackSearchUrl(title, artist)),
    title,
    artist,
  );
}

export async function fetchDeezerAlbumDetail(
  client: SafeEnrichmentHttpClient,
  id: number,
): Promise<Record<string, unknown>> {
  const payload = asRecord(await client.fetchJson(buildDeezerAlbumDetailUrl(id)));
  if (payload.error !== undefined) throw new EnrichmentUnavailableError('http_error');
  if (positiveInt(payload.id) !== id) throw new EnrichmentUnavailableError('invalid_response');
  return payload;
}

export function deezerArtistImageUrl(item: unknown): URL | null {
  const record = asOptionalRecord(item);
  return resolveDeezerImageUrl(record?.picture_xl);
}

export function deezerAlbumCoverUrl(item: unknown): URL | null {
  const record = asOptionalRecord(item);
  return resolveDeezerImageUrl(record?.cover_xl);
}

function mapRecordType(value: unknown): string | null {
  if (typeof value !== 'string') return null;
  switch (value.trim().toLowerCase()) {
    case 'album':
      return 'Album';
    case 'single':
      return 'Single';
    case 'ep':
      return 'EP';
    case 'compile':
      return 'Compilation';
    default:
      return null;
  }
}

function mapDeezerGenres(detail: Record<string, unknown> | null): string[] {
  if (!detail) return [];
  const genres = asOptionalRecord(detail.genres);
  const data = genres?.data;
  if (!Array.isArray(data)) return [];
  const names = new Set<string>();
  for (const entry of data) {
    const genre = asOptionalRecord(entry);
    const name = optionalString(genre?.name, 120);
    if (name) names.add(name);
  }
  return [...names].sort().slice(0, DEEZER_MAX_GENRES);
}

export function mapDeezerArtistEnrichment(
  item: unknown,
  fetchedAt: string,
): ArtistEnrichment {
  const record = asRecord(item);
  const id = requiredId(record);
  const name = requiredString(record.name);
  return {
    source: 'deezer',
    musicbrainzId: null,
    deezerId: id,
    name,
    sortName: null,
    type: null,
    area: null,
    beginDate: null,
    endDate: null,
    disambiguation: null,
    tags: [],
    description: null,
    descriptionSource: null,
    wikipediaUrl: null,
    aliases: [],
    genres: [],
    members: [],
    links: [{ type: 'deezer', url: deezerArtistLink(id) }],
    popularity: {
      fans: nonNegativeInt(record.nb_fan),
      albums: nonNegativeInt(record.nb_album),
      source: 'deezer',
    },
    image: null,
    fetchedAt,
  };
}

export function mapDeezerAlbumEnrichment(
  item: unknown,
  fetchedAt: string,
  detail: Record<string, unknown> | null = null,
): AlbumEnrichment {
  const record = asRecord(item);
  const id = requiredId(record);
  const title = requiredString(record.title);
  const artistRecord = asOptionalRecord(record.artist) ?? asOptionalRecord(detail?.artist);
  const artistCredit = optionalString(artistRecord?.name, 300);
  return {
    source: 'deezer',
    musicbrainzId: null,
    deezerId: id,
    title,
    artistCredit,
    firstReleaseDate: optionalString(detail?.release_date, 32),
    primaryType: mapRecordType(detail?.record_type ?? record.record_type),
    secondaryTypes: [],
    tags: [],
    genres: mapDeezerGenres(detail),
    links: [{ type: 'deezer', url: deezerAlbumLink(id) }],
    cover: null,
    fetchedAt,
  };
}

export function mapDeezerTrackEnrichment(
  item: unknown,
  fetchedAt: string,
): TrackEnrichment {
  const record = asRecord(item);
  const id = requiredId(record);
  const title = requiredString(record.title);
  const artistRecord = asOptionalRecord(record.artist);
  const artistCredit = optionalString(artistRecord?.name, 300);
  const duration = record.duration;
  const lengthMs =
    typeof duration === 'number' &&
    Number.isFinite(duration) &&
    duration >= 0 &&
    Number.isSafeInteger(Math.round(duration * 1000))
      ? Math.round(duration * 1000)
      : null;
  const isrc = optionalString(record.isrc, 64);
  return {
    source: 'deezer',
    musicbrainzId: null,
    deezerId: id,
    title,
    artistCredit,
    lengthMs,
    firstReleaseDate: null,
    isrcs: isrc ? [isrc] : [],
    tags: [],
    genres: [],
    fetchedAt,
  };
}
