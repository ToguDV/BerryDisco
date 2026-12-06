import { StyleSheet, Text, type TextProps } from 'react-native';

import { theme, toneColor, type ToneName, type TypeName } from '../theme';

export type BerryTextProps = TextProps & {
  /** A typography token. There is no default size: a component either names one or inherits. */
  variant?: TypeName;
  tone?: ToneName;
  /** Centred copy is a layout decision, not a style one; keep it at the call site. */
  center?: boolean;
  /** Single-line truncation at the tail, the list-row default. */
  truncated?: boolean;
};

/**
 * The only component that renders text.
 *
 * It exists so that `typography.*` and the text palette are applied in one place: a screen that
 * passes a raw `fontSize` or `color` violates DESIGN_SYSTEM §1.4, and the `no-raw-values` test
 * (src/design/no-raw-values.test.ts) fails on it.
 */
export function BerryText({
  variant = 'bodyMd',
  tone = 'primary',
  center = false,
  truncated = false,
  style,
  ...rest
}: BerryTextProps) {
  return (
    <Text
      {...rest}
      style={[
        theme.type[variant],
        { color: toneColor[tone] },
        center && styles.center,
        truncated && styles.truncated,
        style,
      ]}
    />
  );
}

const styles = StyleSheet.create({
  center: { textAlign: 'center' },
  truncated: { flexShrink: 1 },
});
