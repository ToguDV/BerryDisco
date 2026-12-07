import { StyleSheet, View, type StyleProp, type ViewStyle } from 'react-native';

import { theme } from '../theme';

export type SkeletonProps = {
  width: number | `${number}%`;
  height: number;
  radius?: number;
  style?: StyleProp<ViewStyle>;
};

/**
 * A static block at 60 % (`opacity.placeholder`). No shimmer, no sweep, no animation:
 * DESIGN_SYSTEM §7.13. One `role="status"` per screen announces "Loading …"; the blocks
 * themselves say nothing.
 */
export function Skeleton({ width, height, radius = theme.radius.xs, style }: SkeletonProps) {
  return (
    <View
      style={[
        {
          width,
          height,
          borderRadius: radius,
          backgroundColor: theme.color.surface.raised,
          opacity: theme.opacity.placeholder,
        },
        style,
      ]}
    />
  );
}

export type SkeletonRowsProps = { count?: number };

/** Mirrors a 64 dp row: gutter, 56 dp artwork, two text runs. */
export function SkeletonRows({ count = 12 }: SkeletonRowsProps) {
  return (
    <View accessibilityRole="progressbar" accessibilityLabel="Loading" style={styles.list}>
      {Array.from({ length: count }, (_, index) => (
        <View key={index} style={styles.row}>
          <Skeleton width={theme.size.artwork.row} height={theme.size.artwork.row} radius={theme.radius.sm} />
          <View style={styles.text}>
            <Skeleton
              width={theme.component.skeleton.titleWidth}
              height={theme.component.skeleton.titleHeight}
            />
            <Skeleton width={theme.component.skeleton.metaWidth} height={theme.component.skeleton.metaHeight} />
          </View>
        </View>
      ))}
    </View>
  );
}

const styles = StyleSheet.create({
  list: { paddingTop: theme.space[2] },
  row: {
    height: theme.layout.mobile.rowHeight,
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: theme.layout.mobile.screenGutter,
    gap: theme.space[3],
  },
  text: { gap: theme.space[2] },
});
