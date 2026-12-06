/**
 * The playlist screens' one-line copy, in one place.
 *
 * Data only, two values at most (`DESIGN.md` §7 copy budget): artist and duration for an entry,
 * a title for a missing one. Every number goes through the domain formatters; no screen invents
 * a second format. (`PlaylistListRow` composes its count/duration line as three runs so the two
 * numbers can be `numeric-md` and the words between them `body-sm`.)
 */

import { artistLine } from '@/features/library/domain/entities';
import type { Track } from '@/features/library/domain/entities';
import { formatDurationMs } from '@/features/library/domain/format';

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
  return entry.track?.title ?? 'Missing track';
}
