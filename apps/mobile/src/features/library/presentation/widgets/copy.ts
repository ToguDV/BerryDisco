/**
 * The one place a browse row builds its secondary line.
 *
 * Data only, two values at most (DESIGN.md §7 copy budget): artist and duration for a track,
 * the two counts for an artist, one count for a genre. Every number goes through the domain's
 * `formatCount`; there is no second grouping implementation.
 */

import { formatCount, formatDurationMs } from '../../domain/format';
import { artistLine, type Artist, type Genre, type Track } from '../../domain/entities';

export function trackSecondaryLine(track: Track): string {
  return `${artistLine(track)} · ${formatDurationMs(track.durationMs)}`;
}

export function artistSecondaryLine(artist: Pick<Artist, 'albumCount' | 'trackCount'>): string {
  return `${formatCount(artist.albumCount)} albums · ${formatCount(artist.trackCount)} tracks`;
}

export function genreSecondaryLine(genre: Pick<Genre, 'trackCount'>): string {
  return `${formatCount(genre.trackCount)} tracks`;
}
