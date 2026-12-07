import { Pressable, StyleSheet, View } from 'react-native';

import { BerryText, Icon } from '@/design/components';
import { theme, toneColor } from '@/design/theme';
import { formatCount, formatDurationMs } from '@/features/library/domain/format';

import type { CollectionSummary, PlaylistSummary } from '../../domain/entities';
import { collectionCountRun, countRun } from './copy';

/**
 * One playlist in the Playlists tab: a leading glyph for the manual/smart distinction, the name,
 * and the two numbers a playlist has.
 *
 * It is not `ListRow` because the secondary line is three runs with two type tokens — the count
 * and the duration are `numeric-md`, the words between them `body-sm` — and `ListRow`'s single
 * string cannot carry that. Geometry is the same 64 dp row.
 */
export function PlaylistListRow({
  playlist,
  onPress,
  testID,
}: {
  playlist: PlaylistSummary;
  onPress: () => void;
  testID?: string;
}) {
  return (
    <Pressable
      testID={testID}
      accessibilityRole="button"
      accessibilityLabel={playlist.name}
      onPress={onPress}
      style={({ pressed }) => [styles.row, pressed && styles.pressed]}
    >
      <View style={styles.glyph}>
        <Icon
          name={playlist.isSmart ? 'sliders' : 'list-music'}
          size={theme.size.icon.md}
          color={toneColor.tertiary}
        />
      </View>
      <View style={styles.body}>
        <BerryText variant="titleSm" numberOfLines={1}>
          {playlist.name}
        </BerryText>
        <View style={styles.secondary}>
          <BerryText variant="numericMd" tone="tertiary">
            {formatCount(playlist.itemCount)}
          </BerryText>
          <BerryText variant="bodySm" tone="tertiary">
            {countRun(playlist.itemCount)}
          </BerryText>
          <BerryText variant="numericMd" tone="tertiary">
            {formatDurationMs(playlist.durationMs)}
          </BerryText>
        </View>
      </View>
      <Icon name="chevron-right" size={theme.size.icon.md} color={toneColor.tertiary} />
    </Pressable>
  );
}

/** One collection: a rule glyph, the name, the track count. Read-only in v1, so no action. */
export function CollectionListRow({
  collection,
  onPress,
  testID,
}: {
  collection: CollectionSummary;
  onPress: () => void;
  testID?: string;
}) {
  return (
    <Pressable
      testID={testID}
      accessibilityRole="button"
      accessibilityLabel={collection.name}
      onPress={onPress}
      style={({ pressed }) => [styles.row, pressed && styles.pressed]}
    >
      <View style={styles.glyph}>
        <Icon name="sliders" size={theme.size.icon.md} color={toneColor.tertiary} />
      </View>
      <View style={styles.body}>
        <BerryText variant="titleSm" numberOfLines={1}>
          {collection.name}
        </BerryText>
        <View style={styles.secondary}>
          <BerryText variant="numericMd" tone="tertiary">
            {formatCount(collection.trackCount)}
          </BerryText>
          <BerryText variant="bodySm" tone="tertiary">
            {collectionCountRun(collection.trackCount)}
          </BerryText>
        </View>
      </View>
      <Icon name="chevron-right" size={theme.size.icon.md} color={toneColor.tertiary} />
    </Pressable>
  );
}

const styles = StyleSheet.create({
  row: {
    minHeight: theme.layout.mobile.rowHeight,
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: theme.layout.mobile.screenGutter,
    paddingVertical: theme.space[2],
    gap: theme.space[3],
  },
  pressed: { backgroundColor: theme.color.surface.raised },
  glyph: { width: theme.size.icon.md, alignItems: 'center', justifyContent: 'center' },
  body: { flex: 1, minWidth: 0, gap: theme.space[1] },
  secondary: { flexDirection: 'row', alignItems: 'baseline' },
});
