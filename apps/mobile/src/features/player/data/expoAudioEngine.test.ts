import type { AudioPlayer, AudioStatus } from 'expo-audio';

import type { StreamSource } from '../domain/audioEngine';
import { ExpoAudioEngine, type AudioPluginLoader } from './expoAudioEngine';

/**
 * The adapter is the one player file that talks to the platform, so the lock-screen registration
 * — the difference between background playback and the OS stopping the audio after about three
 * minutes — can only be asserted against a fake plugin. The adapter takes its plugin through a
 * loader, because Jest's VM cannot run the dynamic `import('expo-audio')` it uses in production.
 */

type FakePlayer = {
  setActiveForLockScreen: jest.Mock;
  clearLockScreenControls: jest.Mock;
  remove: jest.Mock;
  play: jest.Mock;
  pause: jest.Mock;
  seekTo: jest.Mock;
  addListener: jest.Mock;
  emit: (status: AudioStatus) => void;
};

const mockPlayers: FakePlayer[] = [];

function newPlayer(): FakePlayer {
  const listeners: Array<(status: AudioStatus) => void> = [];
  return {
    play: jest.fn(),
    pause: jest.fn(),
    seekTo: jest.fn(async () => {}),
    remove: jest.fn(),
    setActiveForLockScreen: jest.fn(),
    clearLockScreenControls: jest.fn(),
    addListener: jest.fn((_event: string, listener: (status: AudioStatus) => void) => {
      listeners.push(listener);
      return { remove: jest.fn() };
    }),
    emit: (status: AudioStatus) => {
      for (const listener of listeners) listener(status);
    },
  };
}

/** An engine whose plugin hands out fake players, recorded in `mockPlayers`. */
function engineWithFakePlayers(): ExpoAudioEngine {
  const loader = (async () => ({
    createAudioPlayer: jest.fn(() => {
      const player = newPlayer();
      mockPlayers.push(player);
      return player as unknown as AudioPlayer;
    }),
  })) as AudioPluginLoader;
  return new ExpoAudioEngine(loader);
}

const METADATA = {
  title: 'Xtal',
  artist: 'Aphex Twin',
  albumTitle: 'Selected Ambient Works 85-92',
};

function status(changes: Partial<AudioStatus> = {}): AudioStatus {
  return {
    id: 'player-1',
    currentTime: 0,
    playbackState: 'readyToPlay',
    timeControlStatus: 'paused',
    reasonForWaitingToPlay: '',
    mute: false,
    duration: 293,
    playing: false,
    loop: false,
    didJustFinish: false,
    isBuffering: false,
    isLoaded: true,
    playbackRate: 1,
    shouldCorrectPitch: false,
    isLive: false,
    currentOffsetFromLive: null,
    error: null,
    ...changes,
  };
}

function source(changes: Partial<StreamSource> = {}): StreamSource {
  return {
    uri: 'http://127.0.0.1:8787/tracks/t1/stream',
    headers: { Authorization: 'Bearer test-token' },
    metadata: METADATA,
    ...changes,
  };
}

/** The loader resolves on a microtask; one tick is enough for the player to exist. */
function tick(): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, 0));
}

function lastPlayer(): FakePlayer {
  const player = mockPlayers[mockPlayers.length - 1];
  if (!player) throw new Error('The adapter did not create a player.');
  return player;
}

/** Loads a source and completes the load, returning the fake player the adapter created. */
async function load(engine: ExpoAudioEngine, changes: Partial<StreamSource> = {}) {
  const loaded = engine.load(source(changes));
  await tick();
  const player = lastPlayer();
  player.emit(status());
  await loaded;
  return player;
}

describe('ExpoAudioEngine lock-screen controls', () => {
  beforeEach(() => {
    mockPlayers.length = 0;
  });

  it('registers the track on the lock screen when the source carries metadata', async () => {
    const engine = engineWithFakePlayers();

    const player = await load(engine);

    expect(player.setActiveForLockScreen).toHaveBeenCalledTimes(1);
    expect(player.setActiveForLockScreen).toHaveBeenCalledWith(true, METADATA);

    engine.dispose();
  });

  it('clears the controls when playback stops', async () => {
    const engine = engineWithFakePlayers();

    const player = await load(engine);
    await engine.stop();

    expect(player.clearLockScreenControls).toHaveBeenCalledTimes(1);

    engine.dispose();
  });

  it('clears the controls when the engine is disposed', async () => {
    const engine = engineWithFakePlayers();

    const player = await load(engine);
    engine.dispose();

    expect(player.clearLockScreenControls).toHaveBeenCalledTimes(1);
  });

  it('leaves the lock screen alone when the source has no metadata', async () => {
    const engine = engineWithFakePlayers();

    const player = await load(engine, { metadata: undefined });

    expect(player.setActiveForLockScreen).not.toHaveBeenCalled();

    engine.dispose();
  });

  it('still plays when the platform has no media session', async () => {
    const engine = engineWithFakePlayers();
    const loaded = engine.load(source());
    await tick();
    const player = lastPlayer();
    player.setActiveForLockScreen.mockImplementation(() => {
      throw new Error('No native module.');
    });
    player.clearLockScreenControls.mockImplementation(() => {
      throw new Error('No native module.');
    });

    player.emit(status());

    await expect(loaded).resolves.toBe(293_000);
    await expect(engine.stop()).resolves.toBeUndefined();

    engine.dispose();
  });
});
