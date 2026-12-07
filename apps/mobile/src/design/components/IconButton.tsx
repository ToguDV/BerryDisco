import { Pressable, StyleSheet, type StyleProp, type ViewStyle } from 'react-native';

import { Icon, type IconRef } from '../Icon';
import { theme, type ToneName, toneColor } from '../theme';

export type IconButtonProps = {
  icon: IconRef;
  /** Required: an icon-only control has no name of its own. */
  label: string;
  onPress?: () => void;
  /** `sm` is the in-row action (28 dp visual), `md` the default 36 dp, `lg` a bar action. */
  size?: 'sm' | 'md' | 'lg';
  disabled?: boolean;
  selected?: boolean;
  tone?: ToneName;
  style?: StyleProp<ViewStyle>;
  testID?: string;
};

const visual = { sm: 28, md: 36, lg: 40 } as const;
const glyph = { sm: 16, md: 20, lg: 24 } as const;

/**
 * Icon-only button: 48 dp hit area, a smaller visual box, radius `sm`, ghost by default.
 * `accessibilityLabel` is not optional — DESIGN_SYSTEM §7.3.
 */
export function IconButton({
  icon,
  label,
  onPress,
  size = 'md',
  disabled = false,
  selected = false,
  tone,
  style,
  testID,
}: IconButtonProps) {
  const box = visual[size];
  const glyphSize = glyph[size];
  return (
    <Pressable
      testID={testID}
      accessibilityRole="button"
      accessibilityLabel={label}
      accessibilityState={{ disabled, selected, busy: false }}
      disabled={disabled}
      onPress={onPress}
      hitSlop={theme.space[2]}
      style={({ pressed }) => [
        styles.hit,
        // The visual box is smaller than the 48 dp target; the remaining space is the target.
        style,
        pressed && !disabled && styles.pressed,
      ]}
    >
      <Pressable
        // Nested visual layer: keeps the 28/36/40 box, radius and hover fill honest.
        pointerEvents="none"
        style={[
          {
            width: box,
            height: box,
            borderRadius: theme.radius.sm,
            alignItems: 'center',
            justifyContent: 'center',
          },
        ]}
      >
        <Icon
          name={icon}
          size={glyphSize}
          color={
            disabled
              ? theme.color.text.disabled
              : selected
                ? theme.color.accent.berry[400]
                : tone
                  ? toneColor[tone]
                  : theme.color.text.secondary
          }
        />
      </Pressable>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  hit: {
    minWidth: theme.size.touchTargetMin,
    minHeight: theme.size.touchTargetMin,
    alignItems: 'center',
    justifyContent: 'center',
  },
  pressed: { backgroundColor: theme.color.surface.raised, borderRadius: theme.radius.sm },
});
