/**
 * Turntable "scratch" (pitch-bend) mapping for the Now Playing vinyl.
 *
 * Dragging the record up speeds it up and raises its pitch; dragging down brakes it.
 * `playbackRate` on the `<audio>` element changes speed and pitch together (turntable
 * physics), so the record sounds like a real platter instead of a tempo-only stretch.
 */

/** Slowest rate while the record is held down (half speed). */
export const SCRATCH_MIN_RATE = 0.5;
/** Fastest rate while the record is pulled up. */
export const SCRATCH_MAX_RATE = 1.75;
/** Vertical drag distance that spans the whole range, in CSS pixels. */
export const SCRATCH_DRAG_RANGE_PX = 220;
/** Degrees the drawn record turns per vertical pixel dragged. */
export const SCRATCH_DEGREES_PER_PX = 1.5;

export function clampRate(rate: number): number {
  if (!Number.isFinite(rate)) return 1;
  return Math.min(SCRATCH_MAX_RATE, Math.max(SCRATCH_MIN_RATE, rate));
}

/** Playback rate for a vertical drag offset (negative = pointer moved up = faster). */
export function scratchRateForDelta(deltaY: number): number {
  if (!Number.isFinite(deltaY)) return 1;
  return clampRate(1 - deltaY / SCRATCH_DRAG_RANGE_PX);
}

/** Normalise an angle in degrees to [0, 360). */
export function normalizeAngle(angle: number): number {
  if (!Number.isFinite(angle)) return 0;
  const wrapped = angle % 360;
  return wrapped < 0 ? wrapped + 360 : wrapped;
}

/** Screen-reader value for the momentary pitch bend. */
export function scratchRateLabel(rate: number): string {
  const percent = Math.round(Math.abs(rate - 1) * 100);
  if (percent === 0) return 'Normal speed';
  return rate > 1 ? `${percent}% faster` : `${percent}% slower`;
}
