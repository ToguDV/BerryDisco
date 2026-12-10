import type { ApiClient } from '@/api/client';
import type { components } from '@/api/schema.g';
import { apiConfig } from '@/core/config/apiConfig';
import { api } from '@/core/services';
import { trackFromWire } from '@/features/library/data/wireMappers';

import type { RadioSeed, Recommendation, RecommendationReason } from '../domain/entities';
import { knownReason } from '../domain/reasons';

type WireRecommendationList = components['schemas']['RecommendationList'];

/**
 * The three M4 surfaces over the shared API client (`docs/api/API.md` §15).
 *
 * They are reads with no cursor: each answers at most `limit` rows in an order the server fixes for
 * a given library and history, so there is nothing to page. A row whose `reason` this build does not
 * know still arrives with its track — the contract adds enum values additively, and losing a playable
 * track to an unknown label would be the worse failure.
 */
export type RecommendationsRepository = {
  radio(seed: RadioSeed, limit?: number): Promise<Recommendation[]>;
  forgotten(limit?: number): Promise<Recommendation[]>;
  discovery(limit?: number): Promise<Recommendation[]>;
};

export class ApiRecommendationsRepository implements RecommendationsRepository {
  constructor(private readonly apiClient: ApiClient = api) {}

  async radio(
    seed: RadioSeed,
    limit: number = apiConfig.recommendationsPageSize,
  ): Promise<Recommendation[]> {
    return this.list('/recommendations/radio', {
      seedType: seed.type,
      seedId: seed.id,
      limit,
    });
  }

  async forgotten(limit: number = apiConfig.recommendationsPageSize): Promise<Recommendation[]> {
    return this.list('/recommendations/forgotten', { limit });
  }

  async discovery(limit: number = apiConfig.recommendationsPageSize): Promise<Recommendation[]> {
    return this.list('/recommendations/discovery', { limit });
  }

  private async list(
    path: string,
    query: Record<string, string | number>,
  ): Promise<Recommendation[]> {
    const response = await this.apiClient.request<WireRecommendationList>(path, { query });
    const rows: Recommendation[] = [];
    for (const item of response.items ?? []) {
      const reason = knownReason(item.reason);
      // An unknown reason keeps the row with the fallback name: the list is about the tracks, and
      // the label is the one piece a newer server can change without breaking this build.
      rows.push({
        track: trackFromWire(item.track),
        reason: (reason ?? 'rediscover') satisfies RecommendationReason,
      });
    }
    return rows;
  }
}

export const recommendationsRepository: RecommendationsRepository = new ApiRecommendationsRepository(
  api,
);
