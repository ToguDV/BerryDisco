import { t } from '@/i18n';

import type { RecommendationReason } from './entities';

/**
 * The visible name of each reason (`docs/api/API.md` §15: every row states one).
 *
 * A name, not a sentence: `DESIGN.md` §1.1 R1 allows "the name of a thing" and forbids the
 * explanation, and §7 caps a row's secondary line at two data values. `similar_to` is named from
 * the user's side — what the row is, not what the server computed — so the list reads as three
 * groups of tracks rather than as three algorithm labels.
 */
const REASON_KEYS: Record<RecommendationReason, string> = {
  similar_to: 'recommendations.reason.similarTo',
  because_you_play: 'recommendations.reason.becauseYouPlay',
  rediscover: 'recommendations.reason.rediscover',
};

export function reasonLabel(reason: RecommendationReason): string {
  return t(REASON_KEYS[reason]);
}

/**
 * A reason the client does not know yet is not shown, and does not hide the row: capabilities and
 * enum values are additive inside v1 (API.md §12), so a newer server may send a fourth reason and
 * an older client must still play the track.
 */
export function knownReason(value: string): RecommendationReason | null {
  return value === 'similar_to' || value === 'because_you_play' || value === 'rediscover'
    ? value
    : null;
}
