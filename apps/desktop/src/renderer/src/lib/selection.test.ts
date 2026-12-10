import { describe, expect, it } from 'vitest';
import { pruneSelection, sameSelection, selectAll, toggleSelection } from './selection';

describe('selection', () => {
  it('adds an id that is not selected and removes one that is', () => {
    const empty = new Set<string>();
    const one = toggleSelection(empty, 'a');
    expect([...one]).toEqual(['a']);
    expect([...toggleSelection(one, 'a')]).toEqual([]);
    // The input is never mutated: a renderer that reuses the old set must not change with it.
    expect(empty.size).toBe(0);
  });

  it('selects everything the table renders', () => {
    expect([...selectAll(['a', 'b', 'c'])]).toEqual(['a', 'b', 'c']);
    expect(selectAll([]).size).toBe(0);
  });

  it('drops ids that left the screen and keeps the rest in order', () => {
    const current = new Set(['a', 'b', 'c']);
    expect([...pruneSelection(current, ['c', 'a', 'd'])]).toEqual(['a', 'c']);
    expect(pruneSelection(current, []).size).toBe(0);
  });

  it('compares sets by membership, not by reference', () => {
    expect(sameSelection(new Set(['a', 'b']), new Set(['b', 'a']))).toBe(true);
    expect(sameSelection(new Set(['a']), new Set(['a', 'b']))).toBe(false);
    expect(sameSelection(new Set(['a']), new Set(['b']))).toBe(false);
  });
});
