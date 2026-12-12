import { Pressable, StyleSheet, type StyleProp, type ViewStyle } from 'react-native';

import { Icon } from '../Icon';
import { theme } from '../theme';

export type PlayButtonProps = {
  /** Required: an icon-only control has no name of its own. */
  label: string;
  onPress: () => void;
  /** 56 in an album/artist header (`size.control.xl`), 48 on an album card (the touch-target floor, so the painted box itself meets it). */
  size?: 'md' | 'lg';
  disabled?: boolean;
  style?: StyleProp<ViewStyle>;
};

/**
 * The one play affordance: a flat berry circle with the filled play glyph.
 *
 * DESIGN_SYSTEM §7.6 (album card, overlapping the artwork) and DESIGN.md screen 5/6
 * (`Play album` / `Play artist`, 56 dp). The glyph is filled because Lucide's stroke triangle
 * reads light next to the fill (DESIGN_SYSTEM §9, exception 2). The card size paints at the
 * 48 dp touch-target floor rather than relying on hitSlop to reach it (A10 rendered pass).
 */
export function PlayButton({ label, onPress, size = 'lg', disabled = false, style }: PlayButtonProps) {
  const box = size === 'lg' ? theme.size.control.xl : theme.size.touchTargetMin;
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={label}
      accessibilityState={{ disabled }}
      disabled={disabled}
      onPress={onPress}
      hitSlop={theme.space[1]}
      style={({ pressed }) => [
        styles.circle,
        {
          width: box,
          height: box,
          borderRadius: box / 2,
          opacity: disabled ? theme.opacity.disabled : 1,
          backgroundColor: pressed ? theme.color.accent.berry[400] : theme.color.accent.berry[500],
        },
        style,
      ]}
    >
      <Icon
        name="play"
        size={size === 'lg' ? theme.size.icon.lg : theme.size.icon.md}
        color={theme.color.text.onAccent}
        fill={theme.color.text.onAccent}
      />
    </Pressable>
  );
}

const styles = StyleSheet.create({
  circle: { alignItems: 'center', justifyContent: 'center' },
});
