import { Platform } from 'react-native';

import type { AudioEngine } from '../domain/audioEngine';
import { SilentEngine } from './silentEngine';

/**
 * The engine factory.
 *
 * Native playback is implemented by the expo-audio adapter; every other platform (the web
 * screenshot harness, and tests) gets the silent engine, so a screen never has to branch on the
 * platform and a screenshot never waits on a decoder.
 */
export function createAudioEngine(): AudioEngine {
  if (Platform.OS === 'web') return new SilentEngine();
  // The adapter is loaded lazily so importing this module in a Node test cannot pull a native
  // module into the module graph.
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const { ExpoAudioEngine } = require('./expoAudioEngine') as typeof import('./expoAudioEngine');
  return new ExpoAudioEngine();
}
