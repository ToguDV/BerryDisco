import type { Track } from '@/features/library/domain/entities';

/**
 * The three recommendation surfaces of M4, as the client sees them
 * (`docs/api/API.md` §15, `ARCHITECTURE.md` §7).
 *
 * Every row carries the reason the server put it there, and the client shows it: `DESIGN.md` §10
 * anti-pattern 3 wants recommendations "a collection like any other, labelled with the feature that
 * produced it", and §1.1 R1 forbids explaining the label. So the label is one of three names, and
 * nothing else travels with a row.
 */
export type RecommendationReason = 'similar_to' | 'because_you_play' | 'rediscover';

export type Recommendation = {
  track: Track;
  reason: RecommendationReason;
};

/** A radio seed: the row the user started from, named by kind because the route takes both. */
export type RadioSeed = { type: 'track' | 'album' | 'artist'; id: string };

/** Which surface a list came from; the screen titles and the empty states differ. */
export type Surface = 'radio' | 'forgotten' | 'discovery';
