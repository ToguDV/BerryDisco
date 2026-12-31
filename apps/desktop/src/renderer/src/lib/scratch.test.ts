import { describe, expect, it } from 'vitest';
import {
  clampRate,
  normalizeAngle,
  scratchRateForDelta,
  scratchRateLabel,
  SCRATCH_DRAG_RANGE_PX,
  SCRATCH_MAX_RATE,
  SCRATCH_MIN_RATE,
} from './scratch';

describe('scratch pitch bend', () => {
  it('speeds up when dragged up, slows down when dragged down and clamps the range', () => {
    expect(scratchRateForDelta(0)).toBe(1);
    expect(scratchRateForDelta(-SCRATCH_DRAG_RANGE_PX / 2)).toBeCloseTo(1.5, 5);
    expect(scratchRateForDelta(SCRATCH_DRAG_RANGE_PX / 2)).toBeCloseTo(0.5, 5);
    expect(scratchRateForDelta(-10_000)).toBe(SCRATCH_MAX_RATE);
    expect(scratchRateForDelta(10_000)).toBe(SCRATCH_MIN_RATE);
    expect(clampRate(Number.NaN)).toBe(1);
  });

  it('wraps rotation angles into [0, 360)', () => {
    expect(normalizeAngle(0)).toBe(0);
    expect(normalizeAngle(370)).toBe(10);
    expect(normalizeAngle(-10)).toBe(350);
    expect(normalizeAngle(Number.NaN)).toBe(0);
  });

  it('labels the screen-reader value for normal, faster and slower playback', () => {
    expect(scratchRateLabel(1)).toBe('Normal speed');
    expect(scratchRateLabel(1.25)).toBe('25% faster');
    expect(scratchRateLabel(0.6)).toBe('40% slower');
  });
});
