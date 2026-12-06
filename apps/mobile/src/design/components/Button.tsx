import { ActivityIndicator, Pressable, StyleSheet, View, type StyleProp, type ViewStyle } from 'react-native';

import { theme } from '../theme';
import { BerryText } from './BerryText';

export type ButtonProps = {
  label: string;
  onPress?: () => void;
  variant?: 'primary' | 'secondary' | 'ghost' | 'destructive';
  /** `md` = 36 dp control, `lg` = 44 dp (the Android default). */
  size?: 'md' | 'lg';
  busy?: boolean;
  disabled?: boolean;
  fullWidth?: boolean;
  style?: StyleProp<ViewStyle>;
  testID?: string;
};

/**
 * Token-only button. `busy` keeps the label and freezes the width (one spinner replacing the
 * leading icon), which is why it is not a generic `disabled` state: DESIGN_SYSTEM §7.1.
 */
export function Button({
  label,
  onPress,
  variant = 'primary',
  size = 'lg',
  busy = false,
  disabled = false,
  fullWidth = false,
  style,
  testID,
}: ButtonProps) {
  const inactive = disabled || busy;
  const palette = {
    primary: { bg: theme.component.button.primary.bg, text: theme.color.text.onAccent },
    secondary: {
      bg: 'transparent',
      text: theme.color.text.primary,
      border: theme.color.border.strong,
    },
    ghost: { bg: 'transparent', text: theme.color.text.secondary },
    destructive: { bg: theme.color.semantic.danger, text: theme.color.text.inverse },
  }[variant];

  return (
    <Pressable
      testID={testID}
      accessibilityRole="button"
      accessibilityLabel={label}
      accessibilityState={{ disabled: inactive, busy }}
      disabled={inactive}
      onPress={onPress}
      style={({ pressed }) => [
        styles.base,
        {
          height: size === 'lg' ? theme.size.control.lg : theme.size.control.md,
          backgroundColor: palette.bg,
          borderRadius:
            variant === 'ghost' ? theme.radius.sm : theme.component.button.primary.radius,
          paddingHorizontal: theme.component.button.primary.paddingX,
          opacity: disabled && !busy ? theme.opacity.disabled : 1,
        },
        'border' in palette && palette.border ? { borderWidth: theme.borderWidth.hairline, borderColor: palette.border } : null,
        pressed && !inactive && styles.pressed,
        fullWidth && styles.fullWidth,
        style,
      ]}
    >
      <View style={styles.content}>
        {busy ? <ActivityIndicator size="small" color={palette.text} /> : null}
        <BerryText
          variant="labelMd"
          style={{ color: palette.text, marginLeft: busy ? theme.space[2] : 0 }}
        >
          {label}
        </BerryText>
      </View>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  base: {
    alignItems: 'center',
    justifyContent: 'center',
    flexDirection: 'row',
  },
  content: { flexDirection: 'row', alignItems: 'center' },
  pressed: { backgroundColor: theme.color.surface.raised },
  fullWidth: { alignSelf: 'stretch' },
});
