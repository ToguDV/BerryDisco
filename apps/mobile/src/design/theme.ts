import { Platform, type TextStyle } from 'react-native';

import {
  borderWidth,
  color,
  component,
  font,
  layout,
  motion,
  opacity,
  platform,
  radius,
  shadow,
  size,
  space,
  typography,
  z,
} from './tokens.g';

/**
 * The single adapter between the generated tokens and React Native.
 *
 * Two things the generated file cannot know, and this file owns:
 *
 * 1. **Font families.** `design/tokens.json` names a font *stack* (`Bricolage Grotesque` first).
 *    React Native takes one family per style and has no CSS fallback chain, and the app ships no
 *    font files — the same choice the Flutter client made, and the same stack the HTML mockup
 *    resolves to on a host without the display face. So the stack collapses to the platform's
 *    system family, which is what the mockup screenshots show. Adding a bundled face later means
 *    `expo-font` plus one line here, not a token change.
 * 2. **Composite resolution.** `typography.*.letterSpacing` is authored in `em` and React Native
 *    wants dp, so the generator resolves it against the type size; this file only maps the
 *    `numeric` family to a monospace face and keeps tabular figures for durations and counters.
 *
 * Screens and components import `theme` and nothing else from `tokens.g`.
 */

const sansFamily =
  Platform.select({ android: 'sans-serif', ios: 'System', default: 'system-ui' }) ?? 'sans-serif';
const numericFamily =
  Platform.select({ android: 'monospace', ios: 'Menlo', default: 'monospace' }) ?? 'monospace';

type TypeEntry = (typeof typography)[keyof typeof typography];

function resolveType(entry: TypeEntry): TextStyle {
  const { fontFamily, tabular, textCase, ...rest } = entry as TypeEntry & {
    tabular?: boolean;
    textCase?: string;
  };
  return {
    ...rest,
    fontFamily: fontFamily === 'numeric' ? numericFamily : sansFamily,
    ...(tabular ? { fontVariant: ['tabular-nums'] as const } : {}),
    ...(textCase === 'uppercase' ? { textTransform: 'uppercase' as const } : {}),
    // Android adds font padding above and below a line box by default; Flutter does not, and
    // leaving it on would make every row 4–6 dp taller than the mockup.
    ...(Platform.OS === 'android' ? { includeFontPadding: false } : {}),
  };
}

const type = {
  displayLg: resolveType(typography.displayLg),
  displayMd: resolveType(typography.displayMd),
  titleLg: resolveType(typography.titleLg),
  titleMd: resolveType(typography.titleMd),
  titleSm: resolveType(typography.titleSm),
  bodyLg: resolveType(typography.bodyLg),
  bodyMd: resolveType(typography.bodyMd),
  bodySm: resolveType(typography.bodySm),
  labelMd: resolveType(typography.labelMd),
  labelXs: resolveType(typography.labelXs),
  numericMd: resolveType(typography.numericMd),
} as const;

export const theme = {
  color,
  space,
  radius,
  borderWidth,
  size,
  layout,
  shadow,
  motion,
  opacity,
  z,
  component,
  /** Family names only. `design/tokens.json` owns the stacks; see the note above. */
  font: { sans: sansFamily, numeric: numericFamily, stacks: font },
  type,
  platform,
} as const;

export type Theme = typeof theme;
export type TypeName = keyof typeof type;
export type Tone = 'primary' | 'secondary' | 'tertiary' | 'disabled' | 'onAccent' | 'accent';

/**
 * Semantic text tones, resolved to tokens. `danger` is the one exception to naming by role,
 * because every consumer of it means "this failed".
 */
export const toneColor = {
  primary: color.text.primary,
  secondary: color.text.secondary,
  tertiary: color.text.tertiary,
  disabled: color.text.disabled,
  onAccent: color.text.onAccent,
  accent: color.accent.berry[400],
  danger: color.semantic.danger,
  success: color.semantic.success,
  warning: color.semantic.warning,
  info: color.semantic.info,
} as const;

export type ToneName = keyof typeof toneColor;
