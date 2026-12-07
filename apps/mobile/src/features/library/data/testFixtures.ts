/**
 * Fixtures shared by the library tests. Data, not assertions: one builder per entity with the
 * contract's field names, so a mapper or a row test reads like the wire format it exercises.
 */

import type { Album, Artist, Genre, Track } from '../domain/entities';
import type { TrackWireInput } from './wireMappers';

export function makeTrack(overrides: Partial<Track> = {}): Track {
  return {
    id: 'track-1',
    title: 'Xtal',
    artists: [{ id: 'artist-1', name: 'Aphex Twin' }],
    albumId: 'album-1',
    albumTitle: 'Selected Ambient Works 85-92',
    albumArtistId: 'artist-1',
    albumArtistName: 'Aphex Twin',
    genreId: 'genre-1',
    genreName: 'Ambient',
    discNo: 1,
    trackNo: 1,
    year: 1992,
    durationMs: 293000,
    codec: 'flac',
    container: 'flac',
    bitrateKbps: 812,
    lossless: true,
    sampleRateHz: 44100,
    channels: 2,
    fileSizeBytes: 30015488,
    metadataConfidence: 'high',
    playCount: 3,
    lastPlayedAt: '2026-12-04T20:11:03Z',
    addedAt: '2026-10-01T09:15:00Z',
    hasCover: true,
    ...overrides,
  };
}

export function makeAlbum(overrides: Partial<Album> = {}): Album {
  return {
    id: 'album-1',
    title: 'Selected Ambient Works 85-92',
    albumArtistId: 'artist-1',
    albumArtistName: 'Aphex Twin',
    year: 1992,
    trackCount: 13,
    durationMs: 4201000,
    addedAt: '2026-10-01T09:15:00Z',
    hasCover: true,
    ...overrides,
  };
}

export function makeArtist(overrides: Partial<Artist> = {}): Artist {
  return {
    id: 'artist-1',
    name: 'Aphex Twin',
    sortName: 'Aphex Twin',
    albumCount: 6,
    trackCount: 104,
    ...overrides,
  };
}

export function makeGenre(overrides: Partial<Genre> = {}): Genre {
  return {
    id: 'genre-1',
    slug: 'ambient',
    name: 'Ambient',
    trackCount: 389,
    ...overrides,
  };
}

/** One track as `components.schemas.Track` declares it (the shape the server sends). */
export function trackWire(
  overrides: Partial<TrackWireInput> & { id: string } = { id: 'track-1' },
): TrackWireInput {
  return {
    title: 'Xtal',
    albumId: 'album-1',
    albumTitle: 'Selected Ambient Works 85-92',
    albumArtistId: 'artist-1',
    albumArtistName: 'Aphex Twin',
    artists: [{ id: 'artist-1', name: 'Aphex Twin' }],
    genreId: 'genre-1',
    genreName: 'Ambient',
    discNo: 1,
    trackNo: 1,
    year: 1992,
    durationMs: 293000,
    codec: 'flac',
    container: 'flac',
    bitrateKbps: 812,
    bitrateMode: 'lossless',
    sampleRateHz: 44100,
    channels: 2,
    fileSizeBytes: 30015488,
    metadataConfidence: 'high',
    playCount: 0,
    lastPlayedAt: null,
    addedAt: '2026-10-01T09:15:00Z',
    hasCover: true,
    ...overrides,
  };
}
