import {
  afterCompletion,
  firstInOrder,
  linearOrder,
  nextInOrder,
  orderFor,
  orderPosition,
  previousInOrder,
  remapOrder,
  seededRandom,
  shuffledOrder,
} from '../domain/playOrder';
import { isResumable } from '../domain/playerMachine';
import { resumePositionFrom, type ResumeRow } from '../domain/resume';

/**
 * `PRODUCT_SPEC.md` §6.1 deferred shuffle to M3 with one condition: a seeded order and a definition
 * of "previous" after a shuffle. These are those two rules, asserted without a player, so the
 * behaviour is reproducible: the same seed produces the same order on every run and every device.
 */

describe('seededRandom', () => {
  it('is deterministic for a seed and differs across seeds', () => {
    const a = seededRandom(1234);
    const b = seededRandom(1234);
    const c = seededRandom(4321);
    const drawsA = [a(), a(), a()];
    const drawsB = [b(), b(), b()];
    const drawsC = [c(), c(), c()];
    expect(drawsA).toEqual(drawsB);
    expect(drawsA).not.toEqual(drawsC);
    for (const value of drawsA) {
      expect(value).toBeGreaterThanOrEqual(0);
      expect(value).toBeLessThan(1);
    }
  });
});

describe('shuffledOrder', () => {
  it('pins the start row first and contains every other row exactly once', () => {
    const order = shuffledOrder(5, 2, 99);
    expect(order[0]).toBe(2);
    expect([...order].sort((a, b) => a - b)).toEqual([0, 1, 2, 3, 4]);
  });

  it('is reproducible for a seed, which is what makes the order testable', () => {
    expect(shuffledOrder(20, 0, 7)).toEqual(shuffledOrder(20, 0, 7));
    expect(shuffledOrder(20, 0, 7)).not.toEqual(shuffledOrder(20, 0, 8));
  });

  it('clamps a stale start index instead of dropping a row', () => {
    const order = shuffledOrder(3, 9, 5);
    expect(order[0]).toBe(2);
    expect([...order].sort((a, b) => a - b)).toEqual([0, 1, 2]);
  });

  it('is empty for an empty queue and singular for one row', () => {
    expect(shuffledOrder(0, 0, 3)).toEqual([]);
    expect(shuffledOrder(1, 0, 3)).toEqual([0]);
  });
});

describe('order arithmetic', () => {
  const order = [2, 0, 3, 1];

  it('linearOrder is the identity permutation', () => {
    expect(linearOrder(4)).toEqual([0, 1, 2, 3]);
    expect(linearOrder(0)).toEqual([]);
  });

  it('orderFor switches between identity and a seeded permutation', () => {
    expect(orderFor(3, false, 1, 42)).toEqual([0, 1, 2]);
    expect(orderFor(3, true, 1, 42)).toEqual(shuffledOrder(3, 1, 42));
  });

  it('walks forward and backward through the permutation, not the queue', () => {
    expect(orderPosition(order, 0)).toBe(1);
    expect(nextInOrder(order, 2)).toBe(0);
    expect(previousInOrder(order, 0)).toBe(2);
    expect(nextInOrder(order, 1)).toBeNull();
    expect(previousInOrder(order, 2)).toBeNull();
  });

  it('reports -1 for a queue index the order does not contain', () => {
    expect(orderPosition(order, 9)).toBe(-1);
    expect(nextInOrder(order, 9)).toBeNull();
  });

  it('repeat one replays, repeat all wraps to the head, off stops at the tail', () => {
    // `order` is [2, 0, 3, 1]: queue row 1 is the tail, row 2 the head, row 0 the second.
    expect(afterCompletion(order, 0, 'one')).toBe(0);
    expect(afterCompletion(order, 1, 'all')).toBe(2);
    expect(afterCompletion(order, 1, 'off')).toBeNull();
    expect(afterCompletion(order, 0, 'off')).toBe(3);
    expect(firstInOrder(order)).toBe(2);
    expect(firstInOrder([])).toBeNull();
  });

  it('remap after a removal keeps the surviving rows in their relative order', () => {
    // Queue 0..4 in shuffled order; rows 1 and 2 are dropped.
    expect(remapOrder([3, 1, 4, 0, 2], [1, 2])).toEqual([1, 2, 0]);
    expect(remapOrder([0, 1, 2], [])).toEqual([0, 1, 2]);
    expect(remapOrder([0, 1, 2], [0, 1, 2])).toEqual([]);
  });
});

describe('resume offer', () => {
  const row = (overrides: Partial<ResumeRow>): ResumeRow => ({
    deviceId: 'desktop',
    trackId: 't1',
    positionMs: 120_000,
    completed: false,
    receivedAt: '2026-12-05T09:58:13Z',
    source: 'desktop',
    ...overrides,
  });
  const options = { selfDeviceId: 'phone', trackId: 't1' };

  it('takes the newest position from another device', () => {
    const rows = [
      row({ deviceId: 'laptop', positionMs: 90_000, receivedAt: '2026-12-04T09:00:00Z' }),
      row({ deviceId: 'desktop', positionMs: 183_000, receivedAt: '2026-12-05T09:00:00Z' }),
    ];
    expect(resumePositionFrom(rows, options)).toBe(183_000);
  });

  it('ignores this device, other tracks and finished listens', () => {
    const rows = [
      row({ deviceId: 'phone', positionMs: 200_000 }),
      row({ trackId: 't2', deviceId: 'desktop', positionMs: 100_000 }),
      row({ deviceId: 'desktop', positionMs: 250_000, completed: true }),
    ];
    expect(resumePositionFrom(rows, options)).toBeNull();
  });

  it('offers nothing on an empty history or a non-finite position', () => {
    expect(resumePositionFrom([], options)).toBeNull();
    expect(resumePositionFrom([row({ positionMs: Number.NaN })], options)).toBeNull();
  });

  it('isResumable excludes a mis-tap and a finished track', () => {
    expect(isResumable(4_999, 293_000)).toBe(false);
    expect(isResumable(5_000, 293_000)).toBe(true);
    expect(isResumable(280_000, 293_000)).toBe(false);
    // An unknown duration cannot rule a position out.
    expect(isResumable(120_000, 0)).toBe(true);
  });
});
