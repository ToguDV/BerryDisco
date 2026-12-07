import { StyleSheet } from 'react-native';

import { render } from '@testing-library/react-native';

import { theme } from '../theme';
import { ProgressBar } from './ProgressBar';

/**
 * The track height is a component token, not a borrowed border width.
 *
 * Before the fix the call sites passed `theme.borderWidth.focus` (2 dp) and the component
 * defaulted to a raw `4`, so the two surfaces that use the bar shipped at half the height
 * `DESIGN_SYSTEM` §7.8 specifies and the only 4 lived as a literal.
 */
describe('ProgressBar', () => {
  it('draws the documented 4 dp track from the component token', async () => {
    const view = await render(<ProgressBar value={0.5} testID="progress-track" />);
    const style = StyleSheet.flatten(view.getByTestId('progress-track').props.style) as {
      height?: number;
    };

    expect(theme.component.progress.trackHeight).toBe(4);
    expect(style.height).toBe(theme.component.progress.trackHeight);
    expect(style.height).not.toBe(theme.borderWidth.focus);
  });
});
