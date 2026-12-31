/**
 * Turns a stored `track_lyrics` row into the contract's `TrackLyrics` payload: the raw LRC text
 * is parsed into `lines` on read (pure, deterministic), so the desktop highlights lines without
 * carrying an LRC parser of its own.
 */
import type { TrackLyrics } from '@berrydisco/contracts';
import { parseLrc } from './lrc.js';
import type { StoredLyrics } from './repository.js';

export function presentTrackLyrics(stored: StoredLyrics): TrackLyrics {
  const lines = stored.syncedLyrics ? parseLrc(stored.syncedLyrics) : [];
  return {
    trackId: stored.trackId,
    source: stored.source,
    instrumental: stored.instrumental,
    synced: lines.length > 0,
    plain: stored.plainLyrics,
    lines,
    fetchedAt: stored.fetchedAt,
  };
}
