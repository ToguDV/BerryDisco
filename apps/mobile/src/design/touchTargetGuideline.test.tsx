import { Pressable, StyleSheet } from 'react-native';

import { render } from '@testing-library/react-native';

jest.mock('lucide-react-native', () => {
  const { createElement } = jest.requireActual<typeof import('react')>('react');
  const { View } = jest.requireActual<typeof import('react-native')>('react-native');
  const glyph = (props: Record<string, unknown>) => createElement(View, props);
  return new Proxy({}, { get: () => glyph });
});

import { theme } from './theme';
import { IconButton } from './components/IconButton';
import { ListRow } from './components/ListRow';

/**
 * The mobile accessibility guidelines (TESTING.md §10, A10): the tap-target guideline (an
 * interactive element meets it when the rendered target — minHeight/height, plus hitSlop on
 * each side — reaches `size.touch-target-min` from tokens), the text-contrast guideline
 * (WCAG AA: 4.5:1 for the text tokens on the surfaces they are documented for), and the
 * labelled-tap-target guideline (an interactive element carries a non-empty accessible name
 * *and* meets the tap-target floor). `@testing-library/react-native` 14 ships no
 * `meetsGuideline`/`textContrastGuideline`/`labeledTapTargetGuideline` matchers, so this
 * suite asserts the same properties directly on the rendered tree and the token values —
 * and includes a negative control per guideline so each gate can fail.
 */

function targetSize(style: unknown): number {
  const resolved =
    typeof style === 'function'
      ? (style as (state: { pressed: boolean }) => unknown)({ pressed: false })
      : style;
  const flat = StyleSheet.flatten(resolved as never) as
    | { minHeight?: number; height?: number; minWidth?: number; width?: number }
    | undefined;
  return Math.max(flat?.minHeight ?? 0, flat?.height ?? 0, flat?.minWidth ?? 0, flat?.width ?? 0);
}

function meetsGuideline(style: unknown, hitSlop?: number): boolean {
  const slop = typeof hitSlop === 'number' ? hitSlop * 2 : 0;
  return targetSize(style) + slop >= theme.size.touchTargetMin;
}

/** WCAG 2.x relative luminance of a `#RRGGBB` token colour. */
function relativeLuminance(hex: string): number {
  const channel = (offset: number): number => {
    const srgb = Number.parseInt(hex.slice(offset, offset + 2), 16) / 255;
    return srgb <= 0.03928 ? srgb / 12.92 : ((srgb + 0.055) / 1.055) ** 2.4;
  };
  return 0.2126 * channel(1) + 0.7152 * channel(3) + 0.0722 * channel(5);
}

function contrastRatio(foreground: string, background: string): number {
  const [light, dark] = [relativeLuminance(foreground), relativeLuminance(background)].sort(
    (a, b) => b - a,
  );
  return (light! + 0.05) / (dark! + 0.05);
}

/** The text-contrast guideline: AA for normal text is 4.5:1. */
function textContrastGuideline(foreground: string, background: string): boolean {
  return contrastRatio(foreground, background) >= 4.5;
}

/** The labelled-tap-target guideline: a non-empty accessible name *and* the 48 dp floor. */
function labeledTapTargetGuideline(props: {
  accessibilityLabel?: unknown;
  style?: unknown;
  hitSlop?: number;
}): boolean {
  const label = typeof props.accessibilityLabel === 'string' ? props.accessibilityLabel.trim() : '';
  const slop =
    typeof props.hitSlop === 'number' ? props.hitSlop : undefined;
  return label.length > 0 && meetsGuideline(props.style, slop);
}

describe('touch-target guideline (Android, 48 dp token floor)', () => {
  it('reads the floor from size.touch-target-min', () => {
    expect(theme.size.touchTargetMin).toBe(48);
  });

  it('ListRow meets the guideline through its token row height', async () => {
    const view = await render(<ListRow title="Track" testID="row" onPress={() => undefined} />);
    const row = view.getByTestId('row');
    expect(row.props.accessibilityLabel).toBe('Track');
    expect(meetsGuideline(row.props.style)).toBe(true);
  });

  it('IconButton meets the guideline at its hit area, including the sm visual', async () => {
    const view = await render(
      <IconButton icon="play" label="Play" size="sm" testID="icon-btn" onPress={() => undefined} />,
    );
    const button = view.getByTestId('icon-btn');
    expect(button.props.accessibilityLabel).toBe('Play');
    expect(meetsGuideline(button.props.style)).toBe(true);
  });

  it('ListRow and IconButton meet the labelled-tap-target guideline', async () => {
    const rowView = await render(<ListRow title="Track" testID="row" onPress={() => undefined} />);
    expect(labeledTapTargetGuideline(rowView.getByTestId('row').props)).toBe(true);
    const iconView = await render(
      <IconButton icon="play" label="Play" size="sm" testID="icon-btn" onPress={() => undefined} />,
    );
    expect(labeledTapTargetGuideline(iconView.getByTestId('icon-btn').props)).toBe(true);
  });

  it('fails an unlabelled target (labelled-tap-target negative control)', async () => {
    const view = await render(
      <Pressable testID="unlabelled" style={{ height: 48, width: 48 }}>
      </Pressable>,
    );
    const props = view.getByTestId('unlabelled').props;
    expect(meetsGuideline(props.style)).toBe(true);
    expect(labeledTapTargetGuideline(props)).toBe(false);
  });

  it('fails a target below the floor (negative control)', async () => {
    const view = await render(
      <Pressable testID="tiny" style={{ height: 24, width: 24 }}>
      </Pressable>,
    );
    expect(meetsGuideline(view.getByTestId('tiny').props.style)).toBe(false);
    expect(meetsGuideline(view.getByTestId('tiny').props.style, 12)).toBe(true);
  });
});

describe('text-contrast guideline (WCAG AA, 4.5:1)', () => {
  it('text.primary, text.secondary and text.tertiary meet AA on canvas', () => {
    const { canvas } = theme.color.surface;
    expect(textContrastGuideline(theme.color.text.primary, canvas)).toBe(true);
    expect(textContrastGuideline(theme.color.text.secondary, canvas)).toBe(true);
    expect(textContrastGuideline(theme.color.text.tertiary, canvas)).toBe(true);
  });

  it('text.primary meets AA on the raised surface it renders on', () => {
    expect(textContrastGuideline(theme.color.text.primary, theme.color.surface.raised)).toBe(true);
  });

  it('fails text.tertiary on surface.overlay (contrast negative control)', () => {
    // tokens.json documents text.tertiary as never used on surface.overlay (4.38:1 there);
    // if a token change ever made this pass, the documented restriction is stale.
    expect(contrastRatio(theme.color.text.tertiary, theme.color.surface.overlay)).toBeLessThan(4.5);
    expect(textContrastGuideline(theme.color.text.tertiary, theme.color.surface.overlay)).toBe(
      false,
    );
  });

});
