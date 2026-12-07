/**
 * The playlist screens' one-line copy, in one place.
 *
 * Data only, two values at most (`DESIGN.md` §7 copy budget): artist and duration for an entry,
 * a title for a missing one. Every number goes through the domain formatters; no screen invents
 * a second format, and the words around the numbers come from `en.json` (`ARCHITECTURE.md` §10).
 * (`PlaylistListRow` composes its count/duration line as three runs so the two numbers can be
 * `numeric-md` and the words between them `body-sm`.)
 */

import { artistLine } from '@/features/library/domain/entities';
import type { Track } from '@/features/library/domain/entities';
import { formatDurationMs } from '@/features/library/domain/format';
import { t } from '@/i18n';

import type { PlaylistEntry } from '../../domain/entities';

/** `Aphex Twin · 4:53` for a hydrated track; null for an entry the server cannot hydrate. */
export function entrySecondary(entry: PlaylistEntry): string | null {
  if (!entry.track) return null;
  return trackSecondary(entry.track);
}

export function trackSecondary(track: Track): string {
  return `${artistLine(track)} · ${formatDurationMs(track.durationMs)}`;
}

/** Primary label for a playlist row: the track title, or the one fact a missing track has. */
export function entryTitle(entry: PlaylistEntry): string {
  return entry.track?.title ?? t('playlists.entry.missingTitle');
}

/** `track` or `tracks`: the noun a count is followed by, in the table like every other word. */
export function countUnit(count: number): string {
  return count === 1 ? t('playlists.counts.track') : t('playlists.counts.tracks');
}

/**
 * The middle run of a playlist's secondary line: ` tracks · `. It is its own table entry because
 * the count and the duration either side of it are separate `numeric-md` runs, so the words and
 * the separators cannot be one composed sentence.
 */
export function countRun(count: number): string {
  return t('playlists.counts.rowRun', { unit: countUnit(count) });
}

/** The same noun, without a duration after it: ` tracks`. */
export function collectionCountRun(count: number): string {
  return t('playlists.counts.collectionRun', { unit: countUnit(count) });
}
