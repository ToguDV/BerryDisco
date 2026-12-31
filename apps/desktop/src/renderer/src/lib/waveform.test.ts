import { describe, expect, it } from 'vitest';
import { buildWave } from './waveform';

describe('buildWave', () => {
  it('is deterministic for a seed and honours the requested bar count', () => {
    const a = buildWave('track-1');
    const b = buildWave('track-1');
    expect(a).toEqual(b);
    expect(a).toHaveLength(72);
    expect(buildWave('track-1', 56)).toHaveLength(56);
  });

  it('keeps every bar within the drawn 16–100% envelope and differs across seeds', () => {
    for (const seed of ['a', 'track-2', '0b9e1d4c-1111-4444-8888-abcdefabcdef']) {
      for (const value of buildWave(seed, 56)) {
        expect(value).toBeGreaterThanOrEqual(16);
        expect(value).toBeLessThanOrEqual(100);
      }
    }
    expect(buildWave('a')).not.toEqual(buildWave('b'));
  });
});
