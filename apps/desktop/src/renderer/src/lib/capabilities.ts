import type { ServerInfo } from '@berrydisco/contracts';

type CapabilitySource = Pick<ServerInfo, 'capabilities' | 'features'>;

/**
 * Capability gating (PRODUCT_SPEC AC-03, API.md §9): a surface exists only when the
 * server advertises it. Unknown capability strings are ignored, never treated as a
 * version signal. `null` (no `/server/info` yet) means the surface stays hidden.
 */
export function hasServerCapability(
  info: CapabilitySource | null | undefined,
  capability: string,
): boolean {
  return info?.capabilities.includes(capability) ?? false;
}

export function hasServerFeature(
  info: CapabilitySource | null | undefined,
  feature: keyof ServerInfo['features'],
): boolean {
  return info?.features[feature] === true;
}

/** `GET /search` surface: the `search` capability is the gate, the flag mirrors it. */
export function canSearch(info: CapabilitySource | null | undefined): boolean {
  return hasServerCapability(info, 'search') && hasServerFeature(info, 'search');
}

/** Listening-stats surface: `stats.detail` / `features.statsDetail`. */
export function canViewStats(info: CapabilitySource | null | undefined): boolean {
  return hasServerCapability(info, 'stats.detail') && hasServerFeature(info, 'statsDetail');
}

/** Organise-library surface: `library.organise` (no boolean flag exists for it). */
export function canOrganiseLibrary(info: CapabilitySource | null | undefined): boolean {
  return hasServerCapability(info, 'library.organise');
}

/** Tag write-back: `PATCH /tracks/{id}` also rewrites the file, reported by `tagWriteStatus`. */
export function canWriteTags(info: CapabilitySource | null | undefined): boolean {
  return hasServerCapability(info, 'library.patch.tag-writeback');
}

/** Explicit MusicBrainz lookup surface: both the capability and `features.externalEnrichment`. */
export function canEnrichMetadata(info: CapabilitySource | null | undefined): boolean {
  return (
    hasServerCapability(info, 'enrichment.musicbrainz') &&
    hasServerFeature(info, 'externalEnrichment')
  );
}

/** Lyrics surface: the `lyrics` capability and `features.lyrics` (ADR-0032). */
export function canViewLyrics(info: CapabilitySource | null | undefined): boolean {
  return hasServerCapability(info, 'lyrics') && hasServerFeature(info, 'lyrics');
}

/** Opt-in Soulseek acquisition surface: `soulseek` capability and `features.soulseek`. */
export function canUseSoulseek(info: CapabilitySource | null | undefined): boolean {
  return hasServerCapability(info, 'soulseek') && hasServerFeature(info, 'soulseek');
}
