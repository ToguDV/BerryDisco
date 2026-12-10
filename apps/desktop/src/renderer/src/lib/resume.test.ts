import { describe, expect, it } from 'vitest';
import type { PlaybackResume } from '@berrydisco/contracts';
import { isResumableAt, pickResumeCandidate } from './resume';

function item(overrides: Partial<PlaybackResume>): PlaybackResume {
  return {
    deviceId: 'device-other',
    trackId: 'track-1',
    positionMs: 60_000,
    msPlayed: 60_000,
    completed: false,
    startedAt: '2026-12-10T09:00:00Z',
    receivedAt: '2026-12-10T09:01:00Z',
    source: 'android',
    ...overrides,
  };
}

describe('pickResumeCandidate', () => {
  it('takes the newest other-device, unfinished, mid-track position', () => {
    const items = [
      item({ trackId: 'own', deviceId: 'device-me' }),
      item({ trackId: 'done', completed: true }),
      item({ trackId: 'chosen' }),
    ];
    expect(pickResumeCandidate(items, 'device-me')?.trackId).toBe('chosen');
  });

  it('ignores positions under three seconds and completed listens', () => {
    expect(pickResumeCandidate([item({ positionMs: 2_999 })], 'device-me')).toBeNull();
    expect(pickResumeCandidate([item({ completed: true })], 'device-me')).toBeNull();
    expect(pickResumeCandidate([], 'device-me')).toBeNull();
  });

  it('treats an unknown own device as no device to exclude', () => {
    expect(pickResumeCandidate([item({})], undefined)?.trackId).toBe('track-1');
    expect(pickResumeCandidate([item({})], null)?.trackId).toBe('track-1');
  });
});

describe('isResumableAt', () => {
  it('requires three seconds in and fifteen seconds left', () => {
    expect(isResumableAt(2_999, 180_000)).toBe(false);
    expect(isResumableAt(3_000, 180_000)).toBe(true);
    expect(isResumableAt(165_000, 180_000)).toBe(true);
    expect(isResumableAt(165_001, 180_000)).toBe(false);
  });

  it('accepts any settled offset when the duration is unknown', () => {
    expect(isResumableAt(60_000, 0)).toBe(true);
  });
});
