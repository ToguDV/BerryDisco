import { fireEvent, render, screen } from '@testing-library/react-native';

import { idlePlayer, type PlayerState } from '../domain/playerState';
import { NowPlaying } from './NowPlaying';
import { trackFixture } from './playerFakes';

const mockPush = jest.fn();
const mockBack = jest.fn();

jest.mock('expo-router', () => ({
  useRouter: () => ({ push: mockPush, back: mockBack }),
  router: { push: mockPush, back: mockBack },
}));

/** Only the inset hook the route background uses; the native provider is not under test. */
jest.mock('react-native-safe-area-context', () => ({
  useSafeAreaInsets: () => ({ top: 0, right: 0, bottom: 0, left: 0 }),
  useSafeAreaFrame: () => ({ x: 0, y: 0, width: 390, height: 844 }),
}));

/** See `MiniPlayer.test.tsx`: the glyphs are not what these tests assert. */
jest.mock('lucide-react-native', () => {
  const { createElement } = jest.requireActual<typeof import('react')>('react');
  const { View } = jest.requireActual<typeof import('react-native')>('react-native');
  const glyph = (props: Record<string, unknown>) => createElement(View, props);
  return new Proxy({}, { get: () => glyph });
});

/** See `MiniPlayer.test.tsx`: a store of the same shape, no machine, no native engine. */
jest.mock('./playback', () => {
  const { create } = jest.requireActual<typeof import('zustand')>('zustand');
  const { idlePlayer: idle } =
    jest.requireActual<typeof import('../domain/playerState')>('../domain/playerState');
  const store = create(() => ({
    state: idle,
    playQueue: jest.fn(async () => {}),
    toggle: jest.fn(async () => {}),
    pause: jest.fn(async () => {}),
    next: jest.fn(async () => {}),
    previous: jest.fn(async () => {}),
    seek: jest.fn(async () => {}),
    retry: jest.fn(async () => {}),
    stop: jest.fn(async () => {}),
    setShuffle: jest.fn(),
    setRepeat: jest.fn(),
    acceptResume: jest.fn(async () => {}),
    dismissResume: jest.fn(),
  }));
  return { usePlayback: store, playbackMachine: jest.fn(), playFrom: jest.fn() };
});

import { usePlayback } from './playback';

const QUEUE = [
  trackFixture({ id: 't1', title: 'Xtal' }),
  trackFixture({ id: 't2', title: 'Ageispolis' }),
  trackFixture({ id: 't3', title: 'Pulsewidth' }),
];

function playerState(changes: Partial<PlayerState> = {}): PlayerState {
  return {
    ...idlePlayer,
    queue: QUEUE,
    index: 1,
    phase: 'playing',
    positionMs: 73_000,
    durationMs: 293_000,
    context: 'Vermilion Hours',
    ...changes,
  };
}

function verb(name: 'playQueue' | 'seek' | 'toggle'): jest.Mock {
  return usePlayback.getState()[name] as unknown as jest.Mock;
}

function dismissResume(): jest.Mock {
  return usePlayback.getState().dismissResume as unknown as jest.Mock;
}

describe('NowPlaying', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    usePlayback.setState({ state: idlePlayer });
  });

  it('renders the title, the two times and the transport', async () => {
    usePlayback.setState({ state: playerState() });
    await render(<NowPlaying />);

    expect(screen.getByTestId('now-playing-title')).toHaveTextContent('Ageispolis');
    expect(screen.getByText('Aphex Twin · Selected Ambient Works 85-92')).toBeTruthy();
    // The context lives in the app bar as a centred eyebrow (the mockup's `LIBRARY`), not as a
    // "Playing from …" sentence in the body: DESIGN.md R1.
    expect(screen.getByText('Vermilion Hours')).toBeTruthy();
    expect(screen.queryByText(/^Playing from /)).toBeNull();
    // 1:13 played of 4:53 leaves 3:40; the times carry the data, the bars are decoration.
    expect(screen.getByText('1:13')).toBeTruthy();
    expect(screen.getByText('-3:40')).toBeTruthy();
    expect(screen.getByLabelText('Seek')).toBeTruthy();

    expect(screen.getByLabelText('Previous')).toBeTruthy();
    expect(screen.getByLabelText('Next')).toBeTruthy();
    expect(screen.getByLabelText('Pause')).toBeTruthy();
    // M3 modes: enabled, and their state is in the accessible name and in `selected`.
    expect(screen.getByLabelText('Shuffle').props.accessibilityState).toEqual({ selected: false });
    expect(screen.getByLabelText('Repeat off').props.accessibilityState).toEqual({ selected: false });
  });

  it('drives the transport through the store', async () => {
    usePlayback.setState({ state: playerState({ phase: 'playing' }) });
    await render(<NowPlaying />);

    await fireEvent.press(screen.getByLabelText('Pause'));
    await fireEvent.press(screen.getByLabelText('Next'));
    await fireEvent.press(screen.getByLabelText('Previous'));
    await fireEvent.press(screen.getByLabelText('Close'));

    expect(verb('toggle')).toHaveBeenCalledTimes(1);
    expect(usePlayback.getState().next).toHaveBeenCalledTimes(1);
    expect(usePlayback.getState().previous).toHaveBeenCalledTimes(1);
    expect(mockBack).toHaveBeenCalledTimes(1);
  });

  it('shows the failure message and two ways to retry', async () => {
    usePlayback.setState({
      state: playerState({ phase: 'failed', failureMessage: 'Could not play this file.' }),
    });
    await render(<NowPlaying />);

    expect(screen.getByText('Could not play this file.')).toBeTruthy();
    // The banner's Retry and the transport's: the one control that can fix the state.
    expect(screen.getAllByLabelText('Retry')).toHaveLength(2);
    expect(screen.queryByLabelText('Pause')).toBeNull();
  });

  it('lists the queue, marks the current row and plays a pressed row', async () => {
    usePlayback.setState({ state: playerState() });
    await render(<NowPlaying />);

    expect(screen.getByLabelText('Xtal')).toBeTruthy();
    expect(screen.getByLabelText('Pulsewidth')).toBeTruthy();
    expect(screen.getByLabelText('Ageispolis').props.accessibilityState).toEqual({
      selected: true,
    });

    await fireEvent.press(screen.getByLabelText('Pulsewidth'));
    expect(verb('playQueue')).toHaveBeenCalledWith([...QUEUE], {
      startIndex: 2,
      context: 'Vermilion Hours',
    });
  });

  it('explains the lyrics milestone instead of faking a tab', async () => {
    usePlayback.setState({ state: playerState() });
    await render(<NowPlaying />);

    await fireEvent.press(screen.getByLabelText('Lyrics'));
    expect(screen.getByText('Arrives in M4')).toBeTruthy();
    expect(screen.queryByLabelText('Xtal')).toBeNull();
  });

  it('offers the resume point with a way to decline it without moving the playhead', async () => {
    usePlayback.setState({ state: playerState({ resume: { positionMs: 73_000 } }) });
    await render(<NowPlaying />);

    expect(screen.getByTestId('resume-offer')).toBeTruthy();
    await fireEvent.press(screen.getByTestId('resume-dismiss'));

    expect(dismissResume()).toHaveBeenCalledTimes(1);
    expect(verb('seek')).not.toHaveBeenCalled();
  });

  it('renders an empty screen with a way back when nothing is playing', async () => {
    await render(<NowPlaying />);

    expect(screen.queryByTestId('now-playing-title')).toBeNull();
    expect(screen.getByText('Nothing playing')).toBeTruthy();

    await fireEvent.press(screen.getByLabelText('Close'));
    expect(mockBack).toHaveBeenCalledTimes(1);
  });
});
