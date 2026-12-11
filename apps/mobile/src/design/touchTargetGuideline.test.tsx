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
 * The mobile tap-target guideline (TESTING.md §10, A10): an interactive element meets it when
 * the rendered target (minHeight/height, plus hitSlop on each side) reaches
 * `size.touch-target-min` from tokens. `@testing-library/react-native` 14 ships no
 * `meetsGuideline` matcher, so this suite asserts the same property directly on the rendered
 * tree — and includes a negative control so the gate can fail.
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

  it('fails a target below the floor (negative control)', async () => {
    const view = await render(
      <Pressable testID="tiny" style={{ height: 24, width: 24 }}>
      </Pressable>,
    );
    expect(meetsGuideline(view.getByTestId('tiny').props.style)).toBe(false);
    expect(meetsGuideline(view.getByTestId('tiny').props.style, 12)).toBe(true);
  });
});
