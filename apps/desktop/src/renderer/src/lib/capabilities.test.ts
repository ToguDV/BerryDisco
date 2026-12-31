import { describe, expect, it } from 'vitest';
import type { ServerInfo } from '@berrydisco/contracts';
import {
  canEnrichMetadata,
  canOrganiseLibrary,
  canSearch,
  canUseSoulseek,
  canViewLyrics,
  canViewStats,
} from './capabilities';

function info(overrides: Partial<ServerInfo> = {}): ServerInfo {
  return {
    name: 'BerryDisco',
    version: '0.1.1',
    apiVersion: 'v1',
    capabilities: [],
    limits: { maxUploadBytes: 1, allowedCodecs: ['flac'], maxTrackDurationSec: 1 },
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
  };
}

describe('desktop capability gating', () => {
  it('hides every surface before /server/info arrives', () => {
    expect(canSearch(undefined)).toBe(false);
    expect(canSearch(null)).toBe(false);
    expect(canViewStats(undefined)).toBe(false);
    expect(canOrganiseLibrary(null)).toBe(false);
    expect(canEnrichMetadata(undefined)).toBe(false);
    expect(canUseSoulseek(undefined)).toBe(false);
    expect(canUseSoulseek(null)).toBe(false);
    expect(canViewLyrics(undefined)).toBe(false);
    expect(canViewLyrics(null)).toBe(false);
  });

  it('shows search only when capability and flag agree', () => {
    const on = info({
      capabilities: ['search'],
      features: { ...info().features, search: true },
    });
    expect(canSearch(on)).toBe(true);
    expect(canSearch(info({ capabilities: ['search'] }))).toBe(false);
    expect(
      canSearch(info({ features: { ...info().features, search: true } })),
    ).toBe(false);
  });

  it('shows stats only under stats.detail, and ignores unknown capabilities', () => {
    const on = info({
      capabilities: ['stats.detail', 'some.future.thing'],
      features: { ...info().features, statsDetail: true },
    });
    expect(canViewStats(on)).toBe(true);
    expect(canSearch(on)).toBe(false);
  });

  it('shows organise only under library.organise', () => {
    expect(canOrganiseLibrary(info({ capabilities: ['library.organise'] }))).toBe(true);
    expect(canOrganiseLibrary(info({ capabilities: ['search'] }))).toBe(false);
  });

  it('shows enrichment only when capability and externalEnrichment agree', () => {
    const on = info({
      capabilities: ['enrichment.musicbrainz'],
      features: { ...info().features, externalEnrichment: true },
    });
    expect(canEnrichMetadata(on)).toBe(true);
    expect(canEnrichMetadata(info({ capabilities: ['enrichment.musicbrainz'] }))).toBe(false);
    expect(
      canEnrichMetadata(info({ features: { ...info().features, externalEnrichment: true } })),
    ).toBe(false);
    expect(canEnrichMetadata(info({ capabilities: ['search'] }))).toBe(false);
  });

  it('shows lyrics only when the capability and features.lyrics agree', () => {
    const on = info({
      capabilities: ['lyrics'],
      features: { ...info().features, lyrics: true },
    });
    expect(canViewLyrics(on)).toBe(true);
    expect(canViewLyrics(info({ capabilities: ['lyrics'] }))).toBe(false);
    expect(canViewLyrics(info({ features: { ...info().features, lyrics: true } }))).toBe(false);
    expect(canViewLyrics(info({ capabilities: ['search'] }))).toBe(false);
  });

  it('shows Soulseek only when the capability and the opt-in flag agree', () => {
    const on = info({
      capabilities: ['soulseek'],
      features: { ...info().features, soulseek: true },
    });
    expect(canUseSoulseek(on)).toBe(true);
    expect(canUseSoulseek(info({ capabilities: ['soulseek'] }))).toBe(false);
    expect(
      canUseSoulseek(info({ features: { ...info().features, soulseek: true } })),
    ).toBe(false);
    expect(canUseSoulseek(info({ capabilities: ['search'] }))).toBe(false);
  });
});
