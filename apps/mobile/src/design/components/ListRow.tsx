import type { ReactNode } from 'react';
import { Pressable, StyleSheet, View } from 'react-native';

import { theme } from '../theme';
import { BerryText } from './BerryText';

export type ListRowProps = {
  title: string;
  /** The secondary line is data only (artist · duration, count · duration). */
  secondary?: string;
  secondaryTone?: 'secondary' | 'tertiary' | 'danger';
  /** 40/56 dp artwork or a 20 dp leading glyph. */
  leading?: ReactNode;
  /** A chevron, a play button or an overflow menu; each is its own 48 dp target. */
  trailing?: ReactNode;
  onPress?: () => void;
  /**
   * Long-press opens the row's sheet (`DESIGN.md` §6.2). Never the only path to anything: every
   * action in the sheet is also a row or a screen (WCAG 2.5.7).
   */
  onLongPress?: () => void;
  accessibilityLabel?: string;
  testID?: string;
  /** Playlist rows in the reorder list add a drag handle after `trailing`. */
  dragHandle?: ReactNode;
};

/**
 * The 64 dp Android list row (`layout.mobile.row-height`): 16 dp gutter, 56 dp leading slot,
 * 12 dp gap, title `title-sm`, one secondary line, trailing affordance.
 */
export function ListRow({
  title,
  secondary,
  secondaryTone = 'tertiary',
  leading,
  trailing,
  onPress,
  onLongPress,
  accessibilityLabel,
  testID,
  dragHandle,
}: ListRowProps) {
  return (
    <Pressable
      testID={testID}
      accessibilityRole={onPress ? 'button' : undefined}
      accessibilityLabel={accessibilityLabel ?? title}
      onPress={onPress}
      onLongPress={onLongPress}
      style={({ pressed }) => [styles.row, pressed && onPress ? styles.pressed : null]}
    >
      {leading ? <View style={styles.leading}>{leading}</View> : null}
      <View style={styles.body}>
        <BerryText variant="titleSm" numberOfLines={1}>
          {title}
        </BerryText>
        {secondary ? (
          <BerryText variant="bodySm" tone={secondaryTone} numberOfLines={1}>
            {secondary}
          </BerryText>
        ) : null}
      </View>
      {trailing ? <View style={styles.trailing}>{trailing}</View> : null}
      {dragHandle}
    </Pressable>
  );
}

const styles = StyleSheet.create({
  row: {
    minHeight: theme.layout.mobile.rowHeight,
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: theme.layout.mobile.screenGutter,
    paddingVertical: theme.space[1],
    gap: theme.space[3],
  },
  pressed: { backgroundColor: theme.color.surface.raised },
  leading: { width: theme.size.artwork.row, alignItems: 'center', justifyContent: 'center' },
  body: { flex: 1, minWidth: 0, gap: theme.space[1] },
  trailing: { flexDirection: 'row', alignItems: 'center' },
});
