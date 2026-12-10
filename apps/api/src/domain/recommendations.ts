import type { RecommendationItem, RecommendationReason, Track } from '@berrydisco/contracts';

/**
 * A track counts as forgotten after this many days without a play. ADR-0012 asks for "low recent
 * plays" without fixing the window; 30 days is the shortest window that still excludes the album
 * the owner is listening to this week. The repository passes it to SQL as an interval, so the
 * number lives here once.
 */
export const FORGOTTEN_AFTER_DAYS = 30;

/** One ordered group of candidates. Earlier groups win ties and duplicates. */
export interface RecommendationStage {
  reason: RecommendationReason;
  tracks: readonly Track[];
}

/**
 * Assembles the response from ranked groups. The contract promises three things that are decided
 * here rather than in SQL: the list never exceeds `limit`, no track appears twice (the first stage
 * that offers it owns its `reason`), and the seed never appears. A stage that runs out simply hands
 * over to the next one, which is what makes a small library return fewer rows instead of failing.
 *
 * Pure and deterministic: same stages and exclusions in, same items out. The database decides the
 * order inside a stage; this function only concatenates and filters.
 */
export function assembleRecommendations(
  stages: readonly RecommendationStage[],
  limit: number,
  excludeTrackIds: readonly string[] = [],
): RecommendationItem[] {
  const items: RecommendationItem[] = [];
  if (limit <= 0) return items;
  const seen = new Set(excludeTrackIds);
  for (const stage of stages) {
    for (const track of stage.tracks) {
      if (items.length >= limit) return items;
      if (seen.has(track.id)) continue;
      seen.add(track.id);
      items.push({ track, reason: stage.reason });
    }
  }
  return items;
}

/**
 * One-reason list (Forgotten favourites, Discovery). Same de-duplication and ceiling as
 * `assembleRecommendations`, expressed for callers that only have one group.
 */
export function toRecommendationItems(
  tracks: readonly Track[],
  reason: RecommendationReason,
  limit: number,
): RecommendationItem[] {
  return assembleRecommendations([{ reason, tracks }], limit);
}
