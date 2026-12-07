import { act, render } from '@testing-library/react-native';

import { SeekWaveform } from './SeekWaveform';

/**
 * The pan responder is created once, so its predicates must follow the props. `NowPlaying` mounts
 * the control while the source is still loading (`durationMs` 0); if the responder captured that
 * first render, the bar would stay inert for the whole track.
 */

const LAYOUT = { nativeEvent: { layout: { x: 0, y: 0, width: 300, height: 44 } } };

/** `render` is async in this version of the testing library; its result is the query set. */
type Rendered = Awaited<ReturnType<typeof render>>;

function touch(locationX: number) {
  return {
    nativeEvent: {
      locationX,
      locationY: 22,
      pageX: locationX,
      pageY: 22,
      timestamp: 1,
      identifier: 1,
      target: 1,
      touches: [],
      changedTouches: [],
    },
    touchHistory: {
      numberActiveTouches: 1,
      indexOfSingleActiveTouch: 0,
      mostRecentTimeStamp: 1,
      touchBank: [
        {
          touchActive: true,
          startPageX: locationX,
          startPageY: 22,
          startTimeStamp: 1,
          currentPageX: locationX,
          currentPageY: 22,
          currentTimeStamp: 1,
          previousPageX: locationX,
          previousPageY: 22,
          previousTimeStamp: 1,
        },
      ],
    },
  };
}

function hit(queries: Rendered) {
  return queries.getByLabelText('Seek');
}

/** The 300 dp bar the component measures before it can map a touch to a time. */
async function measure(queries: Rendered): Promise<void> {
  await act(async () => {
    hit(queries).props.onLayout(LAYOUT);
  });
}

describe('SeekWaveform', () => {
  it('seeks after the duration arrives, not only when it was there at mount', async () => {
    const onSeek = jest.fn();
    const view = await render(<SeekWaveform positionMs={0} durationMs={0} onSeek={onSeek} />);
    await measure(view);

    // A source that has not reported its duration yet cannot be scrubbed.
    expect(hit(view).props.onStartShouldSetResponder(touch(150))).toBe(false);

    await view.rerender(<SeekWaveform positionMs={0} durationMs={293_000} onSeek={onSeek} />);

    // The same responder instance now claims the gesture; the first render's `false` is stale.
    expect(hit(view).props.onStartShouldSetResponder(touch(150))).toBe(true);
    expect(hit(view).props.onMoveShouldSetResponder(touch(150))).toBe(true);

    hit(view).props.onResponderGrant(touch(150));

    // Half of the 300 dp bar is half of 293 000 ms.
    expect(onSeek).toHaveBeenCalledTimes(1);
    expect(onSeek).toHaveBeenCalledWith(146_500);
  });

  it('stays inert while disabled, even with a duration', async () => {
    const onSeek = jest.fn();
    const view = await render(
      <SeekWaveform positionMs={0} durationMs={293_000} onSeek={onSeek} disabled />,
    );
    await measure(view);

    expect(hit(view).props.onStartShouldSetResponder(touch(150))).toBe(false);
    expect(hit(view).props.onMoveShouldSetResponder(touch(150))).toBe(false);
  });
});
