import { describe, expect, it } from 'vitest';
import type { ServerInfo } from '@berrydisco/contracts';
import { hasPlaybackResume, hasRecommendations, radioPath, reasonLabel } from './recommendations';

function info(overrides: Partial<ServerInfo>): ServerInfo {
  return {
    name: 'BerryDisco',
    version: '0.1.1',
    apiVersion: 'v1',
    capabilities: [],
    limits: { maxUploadBytes: 1, allowedCodecs: [], maxTrackDurationSec: 1 },
    features: {
      uploadResume: true,
      dedupeBySha256: true,
      rangeStreaming: true,
      transcodeCache: false,
      smartCollections: true,
      playbackEvents: true,
      search: false,
      statsDetail: false,
      multiDeviceResume: false,
      externalEnrichment: false,
      recommendations: false,
      totp: false,
      soulseek: false,
      lyrics: false,
    },
    ...overrides,
  } as ServerInfo;
}

describe('reasonLabel', () => {
  it('names every server reason and falls back for unknown ones', () => {
    expect(reasonLabel('similar_to')).toBe('Similar tracks');
    expect(reasonLabel('because_you_play')).toBe('Because you play');
    expect(reasonLabel('rediscover')).toBe('Rediscover');
    expect(reasonLabel('future_reason' as never)).toBe('From your library');
  });
});

describe('radioPath', () => {
  it('addresses every seed kind the contract accepts', () => {
    expect(radioPath('track', 't-1')).toBe('/recommendations/radio?seedType=track&seedId=t-1&limit=50');
    expect(radioPath('album', 'a-1')).toBe('/recommendations/radio?seedType=album&seedId=a-1&limit=50');
    expect(radioPath('artist', 'ar-1')).toBe('/recommendations/radio?seedType=artist&seedId=ar-1&limit=50');
  });

  it('encodes the seed id', () => {
    expect(radioPath('album', 'a b/c')).toContain('seedId=a%20b%2Fc');
  });
});

describe('capability gates', () => {
  it('recommendations gate accepts the capability string or the feature flag', () => {
    expect(hasRecommendations(null)).toBe(false);
    expect(hasRecommendations(undefined)).toBe(false);
    expect(hasRecommendations(info({ capabilities: [] }))).toBe(false);
    expect(hasRecommendations(info({ capabilities: ['recommendations'] }))).toBe(true);
    const flagged = info({ capabilities: [] });
    flagged.features.recommendations = true;
    expect(hasRecommendations(flagged)).toBe(true);
  });

  it('playback resume gate accepts the capability string or the feature flag', () => {
    expect(hasPlaybackResume(info({ capabilities: ['playback.resume'] }))).toBe(true);
    const flagged = info({ capabilities: [] });
    flagged.features.multiDeviceResume = true;
    expect(hasPlaybackResume(flagged)).toBe(true);
    expect(hasPlaybackResume(info({ capabilities: [] }))).toBe(false);
  });
});
