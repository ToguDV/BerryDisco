import { useState } from 'react';
import {
  StyleSheet,
  TextInput,
  View,
  type StyleProp,
  type TextInputProps,
  type ViewStyle,
} from 'react-native';

import { theme } from '../theme';
import { BerryText } from './BerryText';

export type TextFieldProps = Omit<TextInputProps, 'style'> & {
  label: string;
  /** One line, shown instead of the border colour: never helper text, never a hint. */
  error?: string;
  disabled?: boolean;
  style?: StyleProp<ViewStyle>;
};

/**
 * 44 dp input with a visible label above it (`DESIGN_SYSTEM` §7.2).
 * Rest: `surface.default` + `border.control`. Focus: `surface.overlay` + berry.400 + 2 dp ring.
 * Invalid: danger border and one line under it. There is no helper-text slot.
 */
export function TextField({ label, error, disabled = false, style, onFocus, onBlur, ...rest }: TextFieldProps) {
  const [focused, setFocused] = useState(false);
  const invalid = Boolean(error);
  return (
    <View style={style}>
      <BerryText variant="labelMd" tone="secondary" style={styles.label}>
        {label}
      </BerryText>
      <TextInput
        {...rest}
        editable={!disabled}
        accessibilityLabel={label}
        accessibilityState={{ disabled }}
        placeholderTextColor={theme.color.text.tertiary}
        selectionColor={theme.component.input.borderFocus}
        onFocus={(event) => {
          setFocused(true);
          onFocus?.(event);
        }}
        onBlur={(event) => {
          setFocused(false);
          onBlur?.(event);
        }}
        style={[
          styles.input,
          focused && !invalid && styles.focus,
          invalid && styles.invalid,
          disabled && styles.disabled,
        ]}
      />
      {error ? (
        <BerryText variant="bodySm" tone="danger" style={styles.error} numberOfLines={2}>
          {error}
        </BerryText>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  label: { marginBottom: theme.space[2] },
  input: {
    height: theme.size.control.lg,
    backgroundColor: theme.component.input.bg,
    borderWidth: theme.borderWidth.hairline,
    borderColor: theme.component.input.border,
    borderRadius: theme.component.input.radius,
    paddingHorizontal: theme.space[3],
    color: theme.color.text.primary,
    ...theme.type.bodyMd,
    includeFontPadding: false,
  },
  focus: {
    backgroundColor: theme.component.input.bgFocus,
    borderColor: theme.component.input.borderFocus,
    borderWidth: theme.borderWidth.focus,
  },
  invalid: { borderColor: theme.color.semantic.danger },
  error: { marginTop: theme.space[2] },
  disabled: { opacity: theme.opacity.disabled },
});
