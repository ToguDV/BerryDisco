import { describe, expect, it } from 'vitest';
import type { Track } from '@berrydisco/contracts';
import {
  assembleRecommendations,
  FORGOTTEN_AFTER_DAYS,
  toRecommendationItems,
} from './recommendations.js';

function track(id: string, overrides: Partial<Track> = {}): Track {
  return {
    id,
    title: `Track ${id}`,
    albumId: '0194d3f2-8f1a-7c3e-9b6d-2a4f5c8e1a21',
    albumTitle: 'Album',
    albumArtistId: '0194d3f2-8f1a-7c3e-9b6d-2a4f5c8e1a31',
    albumArtistName: 'Artist',
    artists: [{ id: '0194d3f2-8f1a-7c3e-9b6d-2a4f5c8e1a31', name: 'Artist' }],
    genreId: null,
    genreSlug: null,
    genreName: null,
    trackNo: 1,
    discNo: 1,
    year: 2026,
    durationMs: 180_000,
    codec: 'flac',
    container: 'flac',
    bitrateKbps: 900,
    bitrateMode: 'lossless',
    sampleRateHz: 44_100,
    channels: 2,
    fileSizeBytes: 1_000_000,
    sha256: 'a'.repeat(64),
    metadataConfidence: 'high',
    playCount: 0,
    lastPlayedAt: null,
    addedAt: '2026-12-01T00:00:00.000Z',
    updatedAt: '2026-12-01T00:00:00.000Z',
    hasCover: false,
    hasExternalCover: false,
    tagWriteStatus: 'none',
    tagWriteError: null,
    ...overrides,
  };
}

describe('assembleRecommendations', () => {
  it('never returns more than the requested limit and stops at it', () => {
    const stages = [
      { reason: 'similar_to' as const, tracks: [track('a'), track('b'), track('c')] },
      { reason: 'because_you_play' as const, tracks: [track('d'), track('e')] },
    ];
    const items = assembleRecommendations(stages, 4);
    expect(items).toHaveLength(4);
    expect(items.map((item) => item.track.id)).toEqual(['a', 'b', 'c', 'd']);
  });

  it('excludes the seed track even when a stage ranks it first', () => {
    const items = assembleRecommendations(
      [{ reason: 'similar_to', tracks: [track('seed'), track('a'), track('b')] }],
      20,
      ['seed'],
    );
    expect(items.map((item) => item.track.id)).toEqual(['a', 'b']);
  });

  it('keeps the first reason when a track appears in two stages', () => {
    const items = assembleRecommendations(
      [
        { reason: 'similar_to', tracks: [track('a'), track('b')] },
        { reason: 'because_you_play', tracks: [track('b'), track('c')] },
      ],
      20,
    );
    expect(items.map((item) => [item.track.id, item.reason])).toEqual([
      ['a', 'similar_to'],
      ['b', 'similar_to'],
      ['c', 'because_you_play'],
    ]);
  });

  it('labels every row with a contract reason', () => {
    const items = assembleRecommendations(
      [
        { reason: 'similar_to', tracks: [track('a'), track('b')] },
        { reason: 'rediscover', tracks: [track('c')] },
      ],
      3,
    );
    const allowed = ['similar_to', 'because_you_play', 'rediscover'];
    expect(items).toHaveLength(3);
    for (const item of items) expect(allowed).toContain(item.reason);
  });

  it('returns an empty list for an empty library instead of throwing', () => {
    expect(assembleRecommendations([], 20)).toEqual([]);
    expect(assembleRecommendations([{ reason: 'rediscover', tracks: [] }], 20)).toEqual([]);
  });

  it('returns an empty list when the limit is not positive', () => {
    expect(assembleRecommendations([{ reason: 'rediscover', tracks: [track('a')] }], 0)).toEqual([]);
    expect(assembleRecommendations([{ reason: 'rediscover', tracks: [track('a')] }], -3)).toEqual([]);
  });

  it('dedupes a single-reason list and applies its ceiling', () => {
    const items = toRecommendationItems(
      [track('a'), track('a'), track('b'), track('c')],
      'rediscover',
      2,
    );
    expect(items.map((item) => item.track.id)).toEqual(['a', 'b']);
    expect(items.every((item) => item.reason === 'rediscover')).toBe(true);
  });
});

describe('FORGOTTEN_AFTER_DAYS', () => {
  it('is a whole number of days, which the SQL interval requires', () => {
    expect(Number.isInteger(FORGOTTEN_AFTER_DAYS)).toBe(true);
    expect(FORGOTTEN_AFTER_DAYS).toBeGreaterThan(0);
  });
});
