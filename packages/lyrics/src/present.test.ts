import { describe, expect, it } from 'vitest';
import { presentTrackLyrics } from './present.js';
import {
  isLyricsAttemptFresh,
  LYRICS_NOT_FOUND_RETRY_MS,
  LYRICS_UNAVAILABLE_RETRY_MS,
  lyricsAttemptRetryMs,
  type StoredLyrics,
} from './repository.js';

const FETCHED_AT = '2026-12-31T10:00:00.000Z';
const TRACK_ID = '0194d3f2-8f1a-7c3e-9b6d-2a4f5c8e1a11';

function stored(overrides: Partial<StoredLyrics> = {}): StoredLyrics {
  return {
    trackId: TRACK_ID,
    source: 'lrclib',
    providerId: 19080,
    instrumental: false,
    plainLyrics: 'Is this the real life?\nIs this just fantasy?',
    syncedLyrics: '[00:00.05] Is this the real life?\n[00:06.51] Is this just fantasy?',
    fetchedAt: FETCHED_AT,
    ...overrides,
  };
}

describe('presentTrackLyrics', () => {
  it('parses the stored LRC into lines and reports synced true', () => {
    expect(presentTrackLyrics(stored())).toEqual({
      trackId: TRACK_ID,
      source: 'lrclib',
      instrumental: false,
      synced: true,
      plain: 'Is this the real life?\nIs this just fantasy?',
      lines: [
        { timeMs: 50, text: 'Is this the real life?' },
        { timeMs: 6_510, text: 'Is this just fantasy?' },
      ],
      fetchedAt: FETCHED_AT,
    });
  });

  it('returns no lines and synced false for a plain-only row', () => {
    const payload = presentTrackLyrics(
      stored({ source: 'lyricsovh', providerId: null, syncedLyrics: null }),
    );
    expect(payload.synced).toBe(false);
    expect(payload.lines).toEqual([]);
    expect(payload.plain).toBe('Is this the real life?\nIs this just fantasy?');
    expect(payload.source).toBe('lyricsovh');
  });

  it('returns synced false for an instrumental row with no text', () => {
    const payload = presentTrackLyrics(
      stored({ instrumental: true, plainLyrics: null, syncedLyrics: null }),
    );
    expect(payload).toMatchObject({ instrumental: true, synced: false, plain: null, lines: [] });
  });

  it('treats unparseable LRC text as not synced instead of failing', () => {
    const payload = presentTrackLyrics(stored({ syncedLyrics: 'not timestamps at all' }));
    expect(payload.synced).toBe(false);
    expect(payload.lines).toEqual([]);
  });
});

describe('lyrics attempt policy', () => {
  const now = new Date('2026-12-31T12:00:00.000Z');

  it('suppresses not_found for 30 days and unavailable for 15 minutes', () => {
    expect(lyricsAttemptRetryMs('not_found')).toBe(LYRICS_NOT_FOUND_RETRY_MS);
    expect(lyricsAttemptRetryMs('unavailable')).toBe(LYRICS_UNAVAILABLE_RETRY_MS);
    expect(LYRICS_NOT_FOUND_RETRY_MS).toBe(30 * 24 * 60 * 60 * 1000);
    expect(LYRICS_UNAVAILABLE_RETRY_MS).toBe(15 * 60 * 1000);
  });

  it('treats an attempt as fresh only inside its window', () => {
    const recent = new Date(now.getTime() - 29 * 24 * 60 * 60 * 1000).toISOString();
    const expired = new Date(now.getTime() - 31 * 24 * 60 * 60 * 1000).toISOString();
    expect(isLyricsAttemptFresh('not_found', recent, now)).toBe(true);
    expect(isLyricsAttemptFresh('not_found', expired, now)).toBe(false);
    expect(isLyricsAttemptFresh('unavailable', recent, now)).toBe(false);
    expect(
      isLyricsAttemptFresh('unavailable', new Date(now.getTime() - 10 * 60 * 1000), now),
    ).toBe(true);
  });

  it('treats an unparseable timestamp as stale', () => {
    expect(isLyricsAttemptFresh('not_found', 'not-a-date', now)).toBe(false);
  });
});
