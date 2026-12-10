import { ScrollView, StyleSheet } from 'react-native';

import { AppBar, EmptyState, Screen } from '@/design/components';
import { theme } from '@/design/theme';
import { t } from '@/i18n';

import type { RadioSeed } from '../domain/entities';
import { RecommendationList } from './RecommendationList';
import { playFromList } from './ForYouSection';
import { failureLineOf, useRadio } from './recommendationsQuery';

export type RadioScreenProps = {
  seed: RadioSeed;
  /** The seed's name for the app bar ("Playing from X"); a track, album or artist name. */
  seedTitle: string;
  onBack?: () => void;
};

/**
 * Radio from one seed (`GET /recommendations/radio`, `DESIGN.md` §4 screen 21).
 *
 * A route of its own rather than a player mode: the list is the surface, and playing a row puts the
 * rest of the list in the queue. The app bar carries the seed's name, because "radio" alone does not
 * say what it is radio *of*, and R1 allows the name of a thing.
 */
export function RadioScreen({ seed, seedTitle, onBack }: RadioScreenProps) {
  const radio = useRadio(seed);

  return (
    <Screen>
      <AppBar title={seedTitle} titleVariant="eyebrow" onBack={onBack} />
      <ScrollView contentContainerStyle={styles.content} testID="radio-screen">
        <RecommendationList
          state={{
            items: radio.data ?? [],
            loading: radio.isPending,
            failure: failureLineOf(radio.error),
            onRetry: () => void radio.refetch(),
            emptyTitle: t('recommendations.radioEmpty'),
          }}
          onPlay={playFromList(radio.data ?? [], seedTitle)}
          testID="radio-list"
        />
        {!radio.isPending && (radio.data ?? []).length === 0 && !radio.error ? (
          <EmptyState icon="radio" title={t('recommendations.radioEmpty')} />
        ) : null}
      </ScrollView>
    </Screen>
  );
}

const styles = StyleSheet.create({
  content: { paddingBottom: theme.space[8] },
});
