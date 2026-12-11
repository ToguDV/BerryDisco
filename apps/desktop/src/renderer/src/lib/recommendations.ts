import type { RecommendationReason, ServerInfo } from '@berrydisco/contracts';

/**
 * The visible name of each server reason (API.md §15). Every recommendation row carries one;
 * a row without a name for its reason shows the enum fallback in the `unknown` arm, never an
 * empty cell, so a future reason still renders something truthful.
 */
export function reasonLabel(reason: RecommendationReason): string {
  switch (reason) {
    case 'similar_to':
      return 'Similar tracks';
    case 'because_you_play':
      return 'Because you play';
    case 'rediscover':
      return 'Rediscover';
    default:
      return 'From your library';
  }
}

/**
 * Capability gate for the recommendation surfaces (AC-03): the `recommendations` capability
 * string, or the coarse `features.recommendations` boolean. Unknown servers without either
 * hide the surface instead of linking to a 404.
 */
export function hasRecommendations(info: ServerInfo | undefined | null): boolean {
  if (!info) return false;
  return info.capabilities.includes('recommendations') || info.features.recommendations === true;
}

/** Capability gate for the multi-device resume prompt (`playback.resume` / `features.multiDeviceResume`). */
export function hasPlaybackResume(info: ServerInfo | undefined | null): boolean {
  if (!info) return false;
  return info.capabilities.includes('playback.resume') || info.features.multiDeviceResume === true;
}

/** The entity kinds `GET /recommendations/radio` accepts as a seed. */
export type RadioSeedType = 'track' | 'album' | 'artist';

/**
 * The radio request for one seed. The contract accepts track, album and artist seeds
 * (`seedType`); the track seed is excluded from its own list server-side, an album or
 * artist seed is a similarity source only.
 */
export function radioPath(seedType: RadioSeedType, seedId: string, limit = 50): string {
  return `/recommendations/radio?seedType=${seedType}&seedId=${encodeURIComponent(seedId)}&limit=${limit}`;
}
