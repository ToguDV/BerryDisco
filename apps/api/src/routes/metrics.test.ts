import { describe, expect, it } from 'vitest';
import { aggregatePoolStates } from './metrics.js';

/**
 * `pg_stat_activity` reports one row per raw state; two different raw states
 * (`idle in transaction`, `idle in transaction (aborted)`) collapse into the
 * published `waiting` bucket. The scrape must sum them: `setGauge` assigns,
 * so reporting per row would let the second row overwrite the first and the
 * gauge would undercount.
 */
describe('aggregatePoolStates', () => {
  it('sums raw states that collapse into the same published bucket', () => {
    const totals = aggregatePoolStates([
      { state: 'idle in transaction', count: 2 },
      { state: 'idle in transaction (aborted)', count: 1 },
      { state: 'idle', count: 3 },
      { state: 'active', count: 1 },
    ]);
    expect(totals.get('waiting')).toBe(3);
    expect(totals.get('idle')).toBe(3);
    expect(totals.get('active')).toBe(1);
  });

  it('maps states the server adds later into waiting instead of dropping them', () => {
    const totals = aggregatePoolStates([{ state: 'disabled', count: 4 }]);
    expect(totals.get('waiting')).toBe(4);
    expect(totals.size).toBe(1);
  });
});
