import { describe, expect, it } from 'vitest';
import type { LyricsLine, TrackLyrics } from '@berrydisco/contracts';
import { QueryError } from './errors';
import {
  activeLyricIndex,
  activeLyricLine,
  LYRICS_PENDING_POLL_MS,
  LYRICS_PENDING_WINDOW_MS,
  lyricLineDistance,
  lyricLineProgress,
  lyricsErrorReason,
  lyricsStatus,
  nextLyricsPoll,
  splitPlainLyrics,
} from './lyrics';

const LINES: LyricsLine[] = [
  { timeMs: 50, text: 'Is this the real life?' },
  { timeMs: 6_510, text: 'Is this just fantasy?' },
  { timeMs: 13_750, text: 'Caught in a landslide' },
];

const LYRICS: TrackLyrics = {
  trackId: 'track-1',
  source: 'lrclib',
  instrumental: false,
  synced: true,
  plain: 'Is this the real life?\nIs this just fantasy?',
  lines: LINES,
  fetchedAt: '2026-12-31T10:00:00.000Z',
};

describe('activeLyricIndex', () => {
  it('returns -1 for an empty list, a non-finite position or before the first line', () => {
    expect(activeLyricIndex([], 1_000)).toBe(-1);
    expect(activeLyricIndex(LINES, Number.NaN)).toBe(-1);
    expect(activeLyricIndex(LINES, 0)).toBe(-1);
    expect(activeLyricIndex(LINES, 49)).toBe(-1);
  });

  it('finds the last line at or before the position', () => {
    expect(activeLyricIndex(LINES, 50)).toBe(0);
    expect(activeLyricIndex(LINES, 51)).toBe(0);
    expect(activeLyricIndex(LINES, 6_509)).toBe(0);
    expect(activeLyricIndex(LINES, 6_510)).toBe(1);
    expect(activeLyricIndex(LINES, 13_750)).toBe(2);
    expect(activeLyricIndex(LINES, 999_999)).toBe(2);
  });

  it('returns the active line object or null', () => {
    expect(activeLyricLine(LINES, 6_600)?.text).toBe('Is this just fantasy?');
    expect(activeLyricLine(LINES, 10)).toBeNull();
    expect(activeLyricLine(null, 1_000)).toBeNull();
  });
});

describe('lyricLineDistance', () => {
  it('buckets lines around the active one: active, ±1 near, ±2 mid, the rest far', () => {
    expect(lyricLineDistance(2, 2)).toBe('active');
    expect(lyricLineDistance(1, 2)).toBe('near');
    expect(lyricLineDistance(3, 2)).toBe('near');
    expect(lyricLineDistance(0, 2)).toBe('mid');
    expect(lyricLineDistance(4, 2)).toBe('mid');
    expect(lyricLineDistance(5, 2)).toBe('far');
  });

  it('counts upcoming lines from the first one before the track reaches a timestamp', () => {
    expect(lyricLineDistance(0, -1)).toBe('near');
    expect(lyricLineDistance(1, -1)).toBe('mid');
    expect(lyricLineDistance(2, -1)).toBe('far');
  });
});

describe('lyricLineProgress', () => {
  it('returns the elapsed fraction between the line start and the next timestamp, clamped to 0–1', () => {
    expect(lyricLineProgress(LINES, 0, 0)).toBe(0);
    expect(lyricLineProgress(LINES, 0, 50)).toBe(0);
    expect(lyricLineProgress(LINES, 0, (50 + 6_510) / 2)).toBeCloseTo(0.5, 5);
    expect(lyricLineProgress(LINES, 0, 6_510)).toBe(1);
    expect(lyricLineProgress(LINES, 0, 6_600)).toBe(1);
  });

  it('lends the last line the previous line duration and yields 0 for degenerate inputs', () => {
    expect(lyricLineProgress(LINES, 2, 13_750)).toBe(0);
    expect(lyricLineProgress(LINES, 2, 13_750 + (13_750 - 6_510) / 2)).toBeCloseTo(0.5, 5);
    expect(lyricLineProgress(LINES, 2, 999_999)).toBe(1);
    expect(lyricLineProgress(LINES, -1, 1_000)).toBe(0);
    expect(lyricLineProgress(LINES, 9, 1_000)).toBe(0);
    expect(lyricLineProgress(LINES, 0, Number.NaN)).toBe(0);
    expect(lyricLineProgress([{ timeMs: 0, text: 'one' }], 0, 500)).toBe(0);
    expect(
      lyricLineProgress(
        [
          { timeMs: 0, text: 'one' },
          { timeMs: 0, text: 'two' },
        ],
        0,
        500,
      ),
    ).toBe(0);
  });
});

describe('splitPlainLyrics', () => {
  it('splits on any line ending and drops blank lines', () => {
    expect(splitPlainLyrics('one\r\ntwo\rthree\n\n  four  \n')).toEqual([
      'one',
      'two',
      'three',
      'four',
    ]);
  });

  it('returns an empty list for null or empty input', () => {
    expect(splitPlainLyrics(null)).toEqual([]);
    expect(splitPlainLyrics('')).toEqual([]);
    expect(splitPlainLyrics('  \n \n')).toEqual([]);
  });
});

describe('lyricsStatus', () => {
  const base = { enabled: true, trackId: 'track-1', data: undefined, error: null, isPending: false };

  it('is disabled when the server does not advertise lyrics or there is no track', () => {
    expect(lyricsStatus({ ...base, enabled: false })).toBe('disabled');
    expect(lyricsStatus({ ...base, trackId: null })).toBe('disabled');
  });

  it('is ready as soon as the row is cached, whatever the previous error was', () => {
    expect(
      lyricsStatus({ ...base, data: LYRICS, error: new QueryError('lyrics_pending', 404, null) }),
    ).toBe('ready');
  });

  it('maps the contract 404 reasons to view states', () => {
    expect(lyricsStatus({ ...base, error: new QueryError('lyrics_pending', 404, null) })).toBe(
      'pending',
    );
    expect(lyricsStatus({ ...base, error: new QueryError('lyrics_not_found', 404, null) })).toBe(
      'none',
    );
    expect(lyricsStatus({ ...base, error: new QueryError('lyrics_unavailable', 404, null) })).toBe(
      'unavailable',
    );
    expect(lyricsStatus({ ...base, error: new QueryError('lyrics_disabled', 404, null) })).toBe(
      'disabled',
    );
    expect(lyricsStatus({ ...base, error: new QueryError('internal_error', 500, null) })).toBe(
      'error',
    );
    expect(lyricsStatus({ ...base, error: new Error('offline') })).toBe('error');
  });

  it('maps the structured details.reason for every contract 404 reason', () => {
    expect(
      lyricsStatus({
        ...base,
        error: new QueryError('not_found', 404, null, { reason: 'lyrics_pending' }),
      }),
    ).toBe('pending');
    expect(
      lyricsStatus({
        ...base,
        error: new QueryError('not_found', 404, null, { reason: 'lyrics_not_found' }),
      }),
    ).toBe('none');
    expect(
      lyricsStatus({
        ...base,
        error: new QueryError('not_found', 404, null, { reason: 'lyrics_unavailable' }),
      }),
    ).toBe('unavailable');
    expect(
      lyricsStatus({
        ...base,
        error: new QueryError('not_found', 404, null, { reason: 'lyrics_disabled' }),
      }),
    ).toBe('disabled');
    expect(
      lyricsStatus({
        ...base,
        error: new QueryError('not_found', 404, null, { reason: 'something_else' }),
      }),
    ).toBe('error');
  });

  it('falls back to the error message when details carry no reason', () => {
    expect(lyricsStatus({ ...base, error: new QueryError('lyrics_pending', 404, null) })).toBe(
      'pending',
    );
    expect(
      lyricsStatus({
        ...base,
        error: new QueryError('lyrics_pending', 404, null, { reason: 42 }),
      }),
    ).toBe('pending');
    expect(
      lyricsErrorReason(
        new QueryError('not_found', 404, null, { reason: 'lyrics_not_found' }),
      ),
    ).toBe('lyrics_not_found');
    expect(lyricsErrorReason(new QueryError('lyrics_pending', 404, null))).toBe('lyrics_pending');
  });

  it('shows the loading state while the first request is in flight', () => {
    expect(lyricsStatus({ ...base, isPending: true })).toBe('loading');
    expect(lyricsStatus({ ...base })).toBe('idle');
  });
});

describe('nextLyricsPoll', () => {
  const START = 1_000_000;

  it('does not poll unless the state is pending for a track', () => {
    expect(nextLyricsPoll({ pending: false, trackId: 't', window: null, now: START })).toEqual({
      intervalMs: false,
      window: null,
    });
    expect(nextLyricsPoll({ pending: true, trackId: '', window: null, now: START })).toEqual({
      intervalMs: false,
      window: null,
    });
  });

  it('keeps one bounded window per track', () => {
    const first = nextLyricsPoll({ pending: true, trackId: 't1', window: null, now: START });
    expect(first).toEqual({
      intervalMs: LYRICS_PENDING_POLL_MS,
      window: { trackId: 't1', startedAt: START },
    });
    const later = nextLyricsPoll({
      pending: true,
      trackId: 't1',
      window: first.window,
      now: START + LYRICS_PENDING_POLL_MS,
    });
    expect(later.intervalMs).toBe(LYRICS_PENDING_POLL_MS);
    expect(later.window).toEqual({ trackId: 't1', startedAt: START });

    const expired = nextLyricsPoll({
      pending: true,
      trackId: 't1',
      window: first.window,
      now: START + LYRICS_PENDING_WINDOW_MS,
    });
    expect(expired.intervalMs).toBe(false);
  });

  it('resets the window for a different track', () => {
    const first = nextLyricsPoll({ pending: true, trackId: 't1', window: null, now: START });
    const next = nextLyricsPoll({
      pending: true,
      trackId: 't2',
      window: first.window,
      now: START + 10_000,
    });
    expect(next).toEqual({
      intervalMs: LYRICS_PENDING_POLL_MS,
      window: { trackId: 't2', startedAt: START + 10_000 },
    });
  });
});
