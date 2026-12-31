/**
 * Lyrics view helpers (ADR-0032). Pure: the active-line lookup the synced view highlights with,
 * plain-text line splitting, the text-to-state mapping for the view and the bounded poll window
 * while the worker fills the `track_lyrics` row.
 */
import type { LyricsLine, TrackLyrics } from '@berrydisco/contracts';
import { QueryError } from './errors';

export type LyricsStatus =
  | 'idle'
  | 'disabled'
  | 'loading'
  | 'pending'
  | 'ready'
  | 'none'
  | 'unavailable'
  | 'error';

/**
 * Index of the last line whose timestamp is at or before `positionMs` (binary search over the
 * ascending `timeMs` list), or -1 before the first line / for an empty list.
 */
export function activeLyricIndex(lines: readonly LyricsLine[], positionMs: number): number {
  if (lines.length === 0 || !Number.isFinite(positionMs)) return -1;
  let low = 0;
  let high = lines.length - 1;
  let found = -1;
  while (low <= high) {
    const mid = (low + high) >> 1;
    const time = lines[mid]!.timeMs;
    if (time <= positionMs) {
      found = mid;
      low = mid + 1;
    } else {
      high = mid - 1;
    }
  }
  return found;
}

export function activeLyricLine(
  lines: readonly LyricsLine[] | null | undefined,
  positionMs: number,
): LyricsLine | null {
  if (!lines) return null;
  const index = activeLyricIndex(lines, positionMs);
  return index >= 0 ? (lines[index] ?? null) : null;
}

export type LyricLineDistance = 'active' | 'near' | 'mid' | 'far';

/**
 * Visual distance bucket of a line from the active one: the active line, its direct neighbours
 * (±1), the second ring (±2) and everything beyond. Before the first line (`activeIndex < 0`)
 * line 0 is the nearest upcoming line and the ring counts from there.
 */
export function lyricLineDistance(index: number, activeIndex: number): LyricLineDistance {
  const distance = activeIndex >= 0 ? Math.abs(index - activeIndex) : index + 1;
  if (activeIndex >= 0 && distance === 0) return 'active';
  if (distance <= 1) return 'near';
  if (distance === 2) return 'mid';
  return 'far';
}

/**
 * Fraction (0–1) of the active line elapsed at `positionMs`, from its `timeMs` to the next
 * line's `timeMs`; the last line borrows the previous line's duration so it can still fill, and
 * single/duplicate-timestamp lines report 0.
 */
export function lyricLineProgress(
  lines: readonly LyricsLine[],
  index: number,
  positionMs: number,
): number {
  if (index < 0 || index >= lines.length || !Number.isFinite(positionMs)) return 0;
  const start = lines[index]!.timeMs;
  const next = lines[index + 1];
  const duration = next
    ? next.timeMs - start
    : index > 0
      ? start - lines[index - 1]!.timeMs
      : 0;
  if (duration <= 0) return 0;
  return Math.max(0, Math.min(1, (positionMs - start) / duration));
}

export function splitPlainLyrics(plain: string | null | undefined): string[] {
  if (!plain) return [];
  return plain
    .split(/\r\n?|\n/)
    .map((line) => line.trim())
    .filter((line) => line.length > 0);
}

/**
 * The contract 404 reason for a lyrics failure: `details.reason` when the API envelope carried one,
 * falling back to the message so errors constructed with the reason as their message still map.
 */
export function lyricsErrorReason(error: QueryError): string | null {
  const reason = error.details?.reason;
  if (typeof reason === 'string') return reason;
  return error.message;
}

/**
 * Maps a lyrics query to the view state. The `GET /tracks/{id}/lyrics` 404 reasons are contract
 * (`details.reason`): `lyrics_pending` keeps the loading state, `lyrics_not_found` and
 * `lyrics_unavailable` are distinct terminal states, and a disabled server hides the surface.
 */
export function lyricsStatus(input: {
  enabled: boolean;
  trackId: string | null;
  data: TrackLyrics | undefined;
  error: unknown;
  isPending: boolean;
}): LyricsStatus {
  if (!input.enabled || !input.trackId) return 'disabled';
  if (input.data) return 'ready';
  if (input.error instanceof QueryError) {
    switch (lyricsErrorReason(input.error)) {
      case 'lyrics_pending':
        return 'pending';
      case 'lyrics_not_found':
        return 'none';
      case 'lyrics_unavailable':
        return 'unavailable';
      case 'lyrics_disabled':
        return 'disabled';
      default:
        return 'error';
    }
  }
  if (input.error) return 'error';
  return input.isPending ? 'loading' : 'idle';
}

export const LYRICS_PENDING_POLL_MS = 1_500;
export const LYRICS_PENDING_WINDOW_MS = 30_000;

export interface LyricsPollWindow {
  trackId: string;
  startedAt: number;
}

export interface LyricsPollDecision {
  intervalMs: number | false;
  window: LyricsPollWindow | null;
}

/**
 * Polls `GET /tracks/{id}/lyrics` while it answers `lyrics_pending`, bounded per track so a
 * missing worker cannot keep a query timer alive forever (ADR-0032: the fetch is on demand).
 */
export function nextLyricsPoll(input: {
  pending: boolean;
  trackId: string;
  window: LyricsPollWindow | null;
  now: number;
}): LyricsPollDecision {
  if (!input.pending || !input.trackId) return { intervalMs: false, window: null };
  const window =
    input.window?.trackId === input.trackId
      ? input.window
      : { trackId: input.trackId, startedAt: input.now };
  if (input.now - window.startedAt >= LYRICS_PENDING_WINDOW_MS) {
    return { intervalMs: false, window };
  }
  return { intervalMs: LYRICS_PENDING_POLL_MS, window };
}
