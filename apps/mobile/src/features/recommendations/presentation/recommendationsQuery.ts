import { useQuery, type UseQueryResult } from '@tanstack/react-query';

import { failureMessage, type ApiFailure } from '@/core/errors/apiFailure';

import type { Recommendation, RadioSeed } from '../domain/entities';
import {
  recommendationsRepository,
  type RecommendationsRepository,
} from '../data/recommendationsApiRepository';

/** One key per surface, so a radio seed and the account-wide lists never share a cache entry. */
export const recommendationKeys = {
  all: () => ['recommendations'] as const,
  radio: (seed: RadioSeed) => ['recommendations', 'radio', seed.type, seed.id] as const,
  forgotten: () => ['recommendations', 'forgotten'] as const,
  discovery: () => ['recommendations', 'discovery'] as const,
};

type Options = { repository?: RecommendationsRepository };

/**
 * The server's answer for one surface, as TanStack Query owns it.
 *
 * Retries are off at the client singleton (`services.ts`), and the capability gate is the server's:
 * a build older than M4 answers 404, and the surface then shows the failure line rather than an
 * empty list — which is the honest rendering of "this server cannot answer".
 */
function useRecommendationQuery(
  key: readonly unknown[],
  fetch: () => Promise<Recommendation[]>,
): UseQueryResult<Recommendation[], ApiFailure> {
  return useQuery<Recommendation[], ApiFailure>({ queryKey: key, queryFn: fetch });
}

/** `GET /recommendations/radio` from a track, album or artist seed. */
export function useRadio(
  seed: RadioSeed,
  options: Options = {},
): UseQueryResult<Recommendation[], ApiFailure> {
  const repository = options.repository ?? recommendationsRepository;
  return useRecommendationQuery(recommendationKeys.radio(seed), () => repository.radio(seed));
}

/** `GET /recommendations/forgotten`: played before, silent for 30 days. */
export function useForgotten(
  options: Options = {},
): UseQueryResult<Recommendation[], ApiFailure> {
  const repository = options.repository ?? recommendationsRepository;
  return useRecommendationQuery(recommendationKeys.forgotten(), () => repository.forgotten());
}

/** `GET /recommendations/discovery`: never played, nearest what the account plays most. */
export function useDiscovery(
  options: Options = {},
): UseQueryResult<Recommendation[], ApiFailure> {
  const repository = options.repository ?? recommendationsRepository;
  return useRecommendationQuery(recommendationKeys.discovery(), () => repository.discovery());
}

/** The one line a list shows on failure: the taxonomy's copy, never the server's message. */
export function failureLineOf(error: unknown): string | null {
  return error ? failureMessage(error as ApiFailure) : null;
}
