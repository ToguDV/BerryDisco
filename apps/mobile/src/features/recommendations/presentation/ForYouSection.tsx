import { View } from 'react-native';

import { SectionHeader } from '@/design/components';
import { playFrom } from '@/features/player/presentation/playback';
import { t } from '@/i18n';

import type { Recommendation } from '../domain/entities';
import type { RecommendationsRepository } from '../data/recommendationsApiRepository';
import { RecommendationList } from './RecommendationList';
import { failureLineOf, useDiscovery, useForgotten } from './recommendationsQuery';

/**
 * "For you": the two account-wide recommendation surfaces, as one scrolling list under two headers
 * (`DESIGN.md` §4 screen 21, §10 anti-pattern 3 — a labelled list, never a hero banner).
 *
 * Radio is not here: it needs a seed, so it is started from the row it resembles (track detail).
 * The two lists are independent queries, so a failed discovery call never blanks the forgotten one.
 */
export type ForYouSectionProps = {
  /** Injected by tests; the app passes the singleton wired to the API client. */
  repository?: RecommendationsRepository;
};

export function ForYouSection({ repository }: ForYouSectionProps) {
  const forgotten = useForgotten({ ...(repository ? { repository } : {}) });
  const discovery = useDiscovery({ ...(repository ? { repository } : {}) });

  return (
    <View testID="for-you">
      <SectionHeader title={t('recommendations.forgottenTitle')} />
      <RecommendationList
        state={{
          items: forgotten.data ?? [],
          loading: forgotten.isPending,
          failure: failureLineOf(forgotten.error),
          onRetry: () => void forgotten.refetch(),
          emptyTitle: t('recommendations.forgottenEmpty'),
        }}
        onPlay={playFromList(forgotten.data ?? [], t('recommendations.forgottenTitle'))}
        testID="for-you-forgotten"
      />
      <SectionHeader title={t('recommendations.discoveryTitle')} />
      <RecommendationList
        state={{
          items: discovery.data ?? [],
          loading: discovery.isPending,
          failure: failureLineOf(discovery.error),
          onRetry: () => void discovery.refetch(),
          emptyTitle: t('recommendations.discoveryEmpty'),
        }}
        onPlay={playFromList(discovery.data ?? [], t('recommendations.discoveryTitle'))}
        testID="for-you-discovery"
      />
    </View>
  );
}

/**
 * The queue a recommendation row plays is its own list, in the server's order: "play from here"
 * means the next recommended row, not the library (`DESIGN.md` §5.6, "Playing from X").
 */
export function playFromList(list: readonly Recommendation[], context: string) {
  return (_item: Recommendation, index: number): void => {
    if (list.length === 0) return;
    playFrom(
      list.map((entry) => entry.track),
      index,
      context,
    );
  };
}
