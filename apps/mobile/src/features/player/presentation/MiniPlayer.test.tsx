import { fireEvent, render, screen } from '@testing-library/react-native';

import { idlePlayer, type PlayerState } from '../domain/playerState';
import { MiniPlayer } from './MiniPlayer';
import { trackFixture } from './playerFakes';

const mockPush = jest.fn();

jest.mock('expo-router', () => ({
  useRouter: () => ({ push: mockPush, back: jest.fn() }),
  router: { push: mockPush, back: jest.fn() },
}));

/**
 * Lucide ships an ESM barrel that this Jest project resolves through the `react-native` export
 * condition, so it is replaced by a view per glyph: these tests assert accessible names and
 * layout, never a path, and the real set is exercised by the web screenshot harness.
 */
jest.mock('lucide-react-native', () => {
  const { createElement } = jest.requireActual<typeof import('react')>('react');
  const { View } = jest.requireActual<typeof import('react-native')>('react-native');
  const glyph = (props: Record<string, unknown>) => createElement(View, props);
  return new Proxy({}, { get: () => glyph });
});

/**
 * The store is replaced with one of the same shape, so the bar can be driven by `setState`
 * without constructing a machine (which would build a native engine at import). The verbs are
 * created inside the factory because module factories run before this file's own bindings exist.
 */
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
  }));
  return { usePlayback: store, playbackMachine: jest.fn(), playFrom: jest.fn() };
});

import { usePlayback } from './playback';

const XTAL = trackFixture({ id: 't1', title: 'Xtal' });

function playerState(changes: Partial<PlayerState> = {}): PlayerState {
  return {
    ...idlePlayer,
    queue: [XTAL],
    index: 0,
    phase: 'playing',
    positionMs: 73_000,
    durationMs: 293_000,
    ...changes,
  };
}

function verb(name: 'toggle' | 'retry' | 'playQueue'): jest.Mock {
  return usePlayback.getState()[name] as unknown as jest.Mock;
}

describe('MiniPlayer', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    usePlayback.setState({ state: idlePlayer });
  });

  it('renders nothing when the queue is empty', async () => {
    const tree = await render(<MiniPlayer />);
    expect(tree.toJSON()).toBeNull();
  });

  it('shows the title and artist of the current track', async () => {
    usePlayback.setState({ state: playerState() });
    await render(<MiniPlayer />);

    expect(screen.getByTestId('mini-player')).toBeTruthy();
    expect(screen.getByText('Xtal')).toBeTruthy();
    expect(screen.getByText('Aphex Twin')).toBeTruthy();
  });

  it('opens the player from the left region', async () => {
    usePlayback.setState({ state: playerState() });
    await render(<MiniPlayer />);

    await fireEvent.press(screen.getByLabelText('Open player'));
    expect(mockPush).toHaveBeenCalledWith('/player');
  });

  it('labels the single control Pause while playing and toggles on press', async () => {
    usePlayback.setState({ state: playerState({ phase: 'playing' }) });
    await render(<MiniPlayer />);

    await fireEvent.press(screen.getByLabelText('Pause'));
    expect(verb('toggle')).toHaveBeenCalledTimes(1);
  });

  it('labels the control Play while paused', async () => {
    usePlayback.setState({ state: playerState({ phase: 'paused' }) });
    await render(<MiniPlayer />);

    expect(screen.getByLabelText('Play')).toBeTruthy();
    expect(screen.queryByLabelText('Pause')).toBeNull();
  });

  it('replaces the artist line with the failure message and offers Retry', async () => {
    usePlayback.setState({
      state: playerState({ phase: 'failed', failureMessage: 'Server unreachable. Retry.' }),
    });
    await render(<MiniPlayer />);

    expect(screen.getByText('Server unreachable. Retry.')).toBeTruthy();
    expect(screen.queryByText('Aphex Twin')).toBeNull();

    await fireEvent.press(screen.getByLabelText('Retry'));
    expect(verb('retry')).toHaveBeenCalledTimes(1);
    expect(verb('toggle')).not.toHaveBeenCalled();
  });
});
