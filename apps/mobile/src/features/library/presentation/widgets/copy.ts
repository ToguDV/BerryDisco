/**
 * The one place a browse row builds its secondary line.
 *
 * Data only, two values at most (DESIGN.md §7 copy budget): artist and duration for a track,
 * the two counts for an artist, one count for a genre. Every number goes through the domain's
 * `formatCount`; there is no second grouping implementation, and the words around the numbers
 * come from `en.json` (`ARCHITECTURE.md` §10).
 */

import { t } from '@/i18n';

import { formatCount, formatDurationMs } from '../../domain/format';
import { artistLine, type Artist, type Genre, type Track } from '../../domain/entities';

export function trackSecondaryLine(track: Track): string {
  return t('library.row.trackLine', {
    artist: artistLine(track),
    duration: formatDurationMs(track.durationMs),
  });
}

export function artistSecondaryLine(artist: Pick<Artist, 'albumCount' | 'trackCount'>): string {
  return t('library.counts.artistLine', {
    albums: formatCount(artist.albumCount),
    tracks: formatCount(artist.trackCount),
  });
}

export function genreSecondaryLine(genre: Pick<Genre, 'trackCount'>): string {
  return t('library.counts.tracks', { count: formatCount(genre.trackCount) });
}
