import { StyleSheet, View } from 'react-native';

import { useCover } from '@/core/media/cover';
import {
  Badge,
  Cover,
  ErrorBanner,
  IconButton,
  ListRow,
  SkeletonRows,
} from '@/design/components';
import { theme } from '@/design/theme';
import { artistLine } from '@/features/library/domain/entities';
import { t } from '@/i18n';

import type { Recommendation } from '../domain/entities';
import { reasonLabel } from '../domain/reasons';

/**
 * One recommended track: artwork, title, the reason's name, and the play action.
 *
 * The reason rides in the trailing slot as a neutral badge rather than under the title, because a
 * row's secondary line is data about the track (artist, duration — `DESIGN.md` §7) while the reason
 * is a category, and R1 forbids turning either into a sentence. Neutral, not coloured: colour means
 * state (R2/R4).
 */
export function RecommendationRow({
  item,
  onPlay,
  testID,
}: {
  item: Recommendation;
  onPlay: () => void;
  testID?: string;
}) {
  const uri = useCover({
    kind: 'track',
    id: item.track.id,
    hasCover: item.track.hasCover,
  });
  return (
    <ListRow
      testID={testID}
      title={item.track.title}
      secondary={artistLine(item.track)}
      leading={<Cover uri={uri} seed={item.track.albumTitle} size={theme.size.artwork.row} radius={theme.radius.sm} />}
      trailing={
        <View style={styles.trailing}>
          {item.reason !== null ? <Badge label={reasonLabel(item.reason)} /> : null}
          <IconButton icon="play" label={t('common.play')} size="md" onPress={onPlay} />
        </View>
      }
      onPress={onPlay}
    />
  );
}

export type RecommendationListState = {
  items: Recommendation[];
  loading: boolean;
  /** One line, already mapped from the failure; null while there is nothing to report. */
  failure: string | null;
  onRetry: () => void;
  /** The empty state's name (`DESIGN.md` §7: at most three words). */
  emptyTitle: string;
};

/**
 * The four states of a recommendation list, in the order `DESIGN.md` P3 requires them: skeleton, one
 * line with a retry, empty state, rows. No cursor and no footer: each surface answers a fixed number
 * of rows in the server's order, so there is nothing to page.
 */
export function RecommendationList({
  state,
  onPlay,
  testID,
}: {
  state: RecommendationListState;
  onPlay: (item: Recommendation, index: number) => void;
  testID?: string;
}) {
  if (state.loading) return <SkeletonRows count={4} />;
  if (state.failure) return <ErrorBanner message={state.failure} onRetry={state.onRetry} />;
  if (state.items.length === 0) {
    return (
      <View style={styles.empty} testID={testID ? `${testID}-empty` : undefined}>
        <Badge label={state.emptyTitle} />
      </View>
    );
  }
  return (
    <View testID={testID}>
      {state.items.map((item, index) => (
        <RecommendationRow
          key={item.track.id}
          item={item}
          onPlay={() => onPlay(item, index)}
          testID={`recommendation-row-${item.track.id}`}
        />
      ))}
    </View>
  );
}

const styles = StyleSheet.create({
  trailing: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: theme.space[2],
  },
  empty: {
    paddingHorizontal: theme.layout.mobile.screenGutter,
    paddingVertical: theme.space[2],
  },
});
