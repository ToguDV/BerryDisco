import type { Track } from '@/features/library/domain/entities';

/**
 * The three recommendation surfaces of M4, as the client sees them
 * (`docs/api/API.md` §15, `ARCHITECTURE.md` §7).
 *
 * Every row carries the reason the server put it there, and the client shows it when this
 * build knows the name (an unknown one travels as `null`, below). `DESIGN.md` §10
 * anti-pattern 3 wants recommendations "a collection like any other, labelled with the feature that
 * produced it", and §1.1 R1 forbids explaining the label. So the label is one of three names, and
 * nothing else travels with a row.
 */
export type RecommendationReason = 'similar_to' | 'because_you_play' | 'rediscover';

/**
 * One recommended track. `reason` is the server's name for the surface that produced the row,
 * or `null` when this build does not know that name yet: an unknown reason is not shown
 * (`reasons.ts`), and inventing a known one would claim a motive the server never stated.
 */
export type Recommendation = {
  track: Track;
  reason: RecommendationReason | null;
};

/** A radio seed: the row the user started from, named by kind because the route takes both. */
export type RadioSeed = { type: 'track' | 'album' | 'artist'; id: string };

/** Which surface a list came from; the screen titles and the empty states differ. */
export type Surface = 'radio' | 'forgotten' | 'discovery';
