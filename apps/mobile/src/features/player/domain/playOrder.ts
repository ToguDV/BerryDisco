/**
 * Shuffle and repeat as arithmetic, without a player.
 *
 * `PRODUCT_SPEC.md` §6.1 defers shuffle to M3 for one reason: "Shuffle needs a seeded order and a
 * definition of *previous* after a shuffle; that is UX design, not a client one-liner." This module
 * is that definition, stated once so the transport buttons have no rules of their own:
 *
 * 1. The order is a permutation of queue indexes, built **once per shuffle session** from a seed,
 *    with the row that is playing placed first. A seed makes the order reproducible, so a test can
 *    assert it and a queued "radio" can be reproduced later.
 * 2. "Previous" follows the shuffled order backwards, not the queue's original order — otherwise
 *    the second press of Previous after a shuffle plays a track the user never heard.
 * 3. Turning shuffle off restores the queue's own order and keeps the playing track, instead of
 *    jumping to whatever index the queue happened to have.
 * 4. Repeat is a transport rule, not an order rule: `one` replays the row that ended, `all` wraps
 *    to the first row of the *current* order, `off` stops on the last one.
 *
 * The queue itself stays `state.queue` in library order; `state.order` is the play order of its
 * indexes. Keeping both means the queue panel can show the list it always showed while the
 * transport follows the permutation.
 */

export type RepeatMode = 'off' | 'all' | 'one';

/** mulberry32: 32-bit state, one multiply-xor round per draw, deterministic across platforms. */
export function seededRandom(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** The unshuffled order: `[0, 1, … length-1]`. */
export function linearOrder(length: number): number[] {
  return Array.from({ length: Math.max(0, length) }, (_value, index) => index);
}

/**
 * A Fisher-Yates permutation with the start row pinned at position 0.
 *
 * `startIndex` outside the queue is clamped, so a stale row index cannot produce an order that
 * drops a track. The shuffle is applied to the rows *after* the start, which is what "shuffle this
 * album from here" means: the row the user tapped plays now, the rest follow in shuffled order.
 */
export function shuffledOrder(length: number, startIndex: number, seed: number): number[] {
  if (length <= 0) return [];
  const start = Math.min(Math.max(startIndex, 0), length - 1);
  const rest = linearOrder(length).filter((index) => index !== start);
  const random = seededRandom(seed);
  for (let i = rest.length - 1; i > 0; i -= 1) {
    const j = Math.floor(random() * (i + 1));
    const a = rest[i] as number;
    const b = rest[j] as number;
    rest[i] = b;
    rest[j] = a;
  }
  return [start, ...rest];
}

/** The order a queue plays in, given the mode. `pinned` keeps the playing row first when shuffling. */
export function orderFor(length: number, shuffle: boolean, pinnedIndex: number, seed: number): number[] {
  return shuffle ? shuffledOrder(length, pinnedIndex, seed) : linearOrder(length);
}

/** Position of a queue index inside the order, or -1 when the queue changed under it. */
export function orderPosition(order: readonly number[], queueIndex: number): number {
  return order.indexOf(queueIndex);
}

/** The queue index one step forward in the order, or null at its end. */
export function nextInOrder(order: readonly number[], queueIndex: number): number | null {
  const position = orderPosition(order, queueIndex);
  if (position < 0) return null;
  return order[position + 1] ?? null;
}

/** The queue index one step back in the order, or null at its start. */
export function previousInOrder(order: readonly number[], queueIndex: number): number | null {
  const position = orderPosition(order, queueIndex);
  if (position < 0) return null;
  return order[position - 1] ?? null;
}

/** The first queue index of the order, which is where `repeat: all` wraps to. */
export function firstInOrder(order: readonly number[]): number | null {
  return order[0] ?? null;
}

/**
 * What follows a track that reached its end.
 *
 * `repeat: one` replays the same queue index (the caller seeks to zero instead of reloading, so
 * the session's telemetry still records a completed listen); `repeat: all` wraps to the head of
 * the order; `off` at the end stops. `next` returns the queue index, and `null` means "stop".
 */
export function afterCompletion(
  order: readonly number[],
  queueIndex: number,
  repeat: RepeatMode,
): number | null {
  if (repeat === 'one') return queueIndex;
  const next = nextInOrder(order, queueIndex);
  if (next !== null) return next;
  return repeat === 'all' ? firstInOrder(order) : null;
}

/**
 * Re-map an order after tracks were dropped from the queue.
 *
 * `removed` holds the queue indexes that left, ascending. The surviving indexes keep their relative
 * order, so dropping a track from an album does not reshuffle the rest mid-listen.
 */
export function remapOrder(order: readonly number[], removed: readonly number[]): number[] {
  const dropped = new Set(removed);
  const remapped: number[] = [];
  for (const queueIndex of order) {
    const shift = removed.filter((index) => index < queueIndex).length;
    if (dropped.has(queueIndex)) continue;
    remapped.push(queueIndex - shift);
  }
  return remapped;
}
