/**
 * The essentia → signal-fallback seam. The fallback is honest (it labels the row
 * `signal-fallback`), but a silent `catch` would hide a systemic WASM failure: every track would
 * degrade without one log line naming the reason. This file stubs the analyser to prove the
 * failure reaches the caller's hook — the row-level label is asserted in `features.test.ts`.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('./essentia.js', () => ({ essentiaFeatures: vi.fn() }));

const { essentiaFeatures } = await import('./essentia.js');
const { analyzeSamples } = await import('./analyze.js');
const { ANALYSIS_SAMPLE_RATE } = await import('./signal.js');

const analyser = vi.mocked(essentiaFeatures);

function quietSignal(): Float32Array {
  return new Float32Array(ANALYSIS_SAMPLE_RATE);
}

describe('analyzeSamples', () => {
  beforeEach(() => {
    analyser.mockReset();
  });

  it('reports the essentia failure before falling back to the signal estimators', async () => {
    const failure = new Error('essentia.js WASM did not load');
    analyser.mockRejectedValue(failure);
    const reported: unknown[] = [];

    const features = await analyzeSamples(quietSignal(), {}, (error) => reported.push(error));

    expect(reported).toEqual([failure]);
    expect(features.source).toBe('signal-fallback');
    expect(features.analyzerVersion).not.toContain('essentia.js');
  });

  it('keeps the essentia source when the analyser succeeds', async () => {
    analyser.mockResolvedValue({
      bpm: 120,
      key: 'A',
      scale: 'minor',
      energy: 0.5,
      valence: 0.5,
      loudness: -14,
      danceability: 1.4,
      source: 'essentia',
      analyzerVersion: 'essentia.js-0.1.3+berrydisco-signal-1',
    });
    const reported: unknown[] = [];

    const features = await analyzeSamples(quietSignal(), {}, (error) => reported.push(error));

    expect(reported).toEqual([]);
    expect(features.source).toBe('essentia');
    expect(features.analyzerVersion).toContain('essentia.js');
  });
});
