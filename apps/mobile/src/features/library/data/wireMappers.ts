/**
 * The contract -> domain boundary, in one place.
 *
 * The generated types describe what a well-behaved server sends; a real one behind a proxy, an
 * older build or a truncated fixture may send less. Every mapper below therefore reads a *loose*
 * input and returns a complete domain object: a missing optional field becomes null, a missing
 * count becomes 0, a missing list becomes `[]`, and a date stays the ISO string the server sent
 * (the screens format it, never the data layer).
 *
 * One `trackFromWire` serves the library and, later, playlists: two mappers would drift the
 * moment the contract gains a field.
 */

import type { components } from '@/api/schema.g';

import type { Album, Artist, ArtistRef, Genre, Track } from '../domain/entities';

export type WireTrack = components['schemas']['Track'];
export type WireAlbum = components['schemas']['Album'];
export type WireArtist = components['schemas']['Artist'];
export type WireGenre = components['schemas']['Genre'];
export type WireArtistRef = components['schemas']['ArtistRef'];

/** A track as it may actually arrive: every field optional, refs possibly partial. */
export type TrackWireInput = {
  [K in Exclude<keyof WireTrack, 'artists'>]?: WireTrack[K] | null;
} & {
  artists?: readonly (Partial<WireArtistRef> | null | undefined)[] | null;
};

export type AlbumWireInput = { [K in keyof WireAlbum]?: WireAlbum[K] | null };
export type ArtistWireInput = { [K in keyof WireArtist]?: WireArtist[K] | null };
export type GenreWireInput = { [K in keyof WireGenre]?: WireGenre[K] | null };

function text(value: unknown, fallback = ''): string {
  return typeof value === 'string' ? value : fallback;
}

function nullableText(value: unknown): string | null {
  return typeof value === 'string' ? value : null;
}

function count(value: unknown): number {
  return typeof value === 'number' && Number.isFinite(value) ? value : 0;
}

function nullableCount(value: unknown): number | null {
  return typeof value === 'number' && Number.isFinite(value) ? value : null;
}

/** A credit without an id cannot be linked or deduped, so it is not a credit. */
function artistRefs(value: unknown): ArtistRef[] {
  if (!Array.isArray(value)) return [];
  const refs: ArtistRef[] = [];
  for (const entry of value) {
    if (!entry || typeof entry !== 'object') continue;
    const record = entry as { id?: unknown; name?: unknown };
    if (typeof record.id !== 'string' || record.id.length === 0) continue;
    refs.push({ id: record.id, name: text(record.name) });
  }
  return refs;
}

export function trackFromWire(track: TrackWireInput): Track {
  return {
    id: text(track.id),
    title: text(track.title),
    artists: artistRefs(track.artists),
    albumId: text(track.albumId),
    albumTitle: text(track.albumTitle),
    albumArtistId: text(track.albumArtistId),
    albumArtistName: text(track.albumArtistName),
    genreId: nullableText(track.genreId),
    genreName: nullableText(track.genreName),
    discNo: count(track.discNo),
    trackNo: count(track.trackNo),
    year: nullableCount(track.year),
    durationMs: count(track.durationMs),
    codec: text(track.codec, 'unknown'),
    container: text(track.container, 'unknown'),
    bitrateKbps: count(track.bitrateKbps),
    lossless: track.bitrateMode === 'lossless',
    sampleRateHz: count(track.sampleRateHz),
    channels: count(track.channels),
    fileSizeBytes: count(track.fileSizeBytes),
    metadataConfidence: text(track.metadataConfidence, 'low'),
    playCount: count(track.playCount),
    lastPlayedAt: nullableText(track.lastPlayedAt),
    addedAt: text(track.addedAt),
    hasCover: track.hasCover === true,
  };
}

export function albumFromWire(album: AlbumWireInput): Album {
  return {
    id: text(album.id),
    title: text(album.title),
    albumArtistId: text(album.albumArtistId),
    albumArtistName: text(album.albumArtistName),
    year: nullableCount(album.year),
    trackCount: count(album.trackCount),
    durationMs: count(album.durationMs),
    addedAt: text(album.addedAt),
    hasCover: album.hasCover === true,
  };
}

export function artistFromWire(artist: ArtistWireInput): Artist {
  return {
    id: text(artist.id),
    name: text(artist.name),
    sortName: text(artist.sortName),
    albumCount: count(artist.albumCount),
    trackCount: count(artist.trackCount),
  };
}

export function genreFromWire(genre: GenreWireInput): Genre {
  return {
    id: text(genre.id),
    slug: text(genre.slug),
    name: text(genre.name),
    trackCount: count(genre.trackCount),
  };
}
