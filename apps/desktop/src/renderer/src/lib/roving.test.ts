import { describe, expect, it } from 'vitest';
import { ROW_PAGE_SIZE, isRowSelectionKey, nextRowIndex } from './roving';

describe('roving row navigation', () => {
  it('moves one row with the arrow keys and clamps at the ends', () => {
    expect(nextRowIndex('ArrowDown', 0, 3)).toBe(1);
    expect(nextRowIndex('ArrowDown', 2, 3)).toBe(2);
    expect(nextRowIndex('ArrowUp', 2, 3)).toBe(1);
    expect(nextRowIndex('ArrowUp', 0, 3)).toBe(0);
  });

  it('jumps Home/End and moves one 14-row viewport with PageUp/PageDown', () => {
    expect(ROW_PAGE_SIZE).toBe(14);
    expect(nextRowIndex('Home', 10, 100)).toBe(0);
    expect(nextRowIndex('End', 10, 100)).toBe(99);
    expect(nextRowIndex('PageDown', 5, 100)).toBe(19);
    expect(nextRowIndex('PageDown', 95, 100)).toBe(99);
    expect(nextRowIndex('PageUp', 20, 100)).toBe(6);
    expect(nextRowIndex('PageUp', 5, 100)).toBe(0);
  });

  it('returns null for unhandled keys or an empty list', () => {
    expect(nextRowIndex('ArrowLeft', 1, 3)).toBeNull();
    expect(nextRowIndex('Enter', 1, 3)).toBeNull();
    expect(nextRowIndex('ArrowDown', 0, 0)).toBeNull();
  });
});

describe('row selection keyboard chord', () => {
  it('accepts Shift+Space and Ctrl/Cmd+Space but not transport Space or Alt+Space', () => {
    expect(isRowSelectionKey({ code: 'Space', key: ' ', shiftKey: true })).toBe(true);
    expect(isRowSelectionKey({ code: 'Space', key: ' ', ctrlKey: true })).toBe(true);
    expect(isRowSelectionKey({ code: 'Space', key: ' ', metaKey: true })).toBe(true);
    expect(isRowSelectionKey({ code: 'Space', key: ' ' })).toBe(false);
    expect(isRowSelectionKey({ code: 'Space', key: ' ', altKey: true, shiftKey: true })).toBe(false);
    expect(isRowSelectionKey({ code: 'KeyX', key: 'x', shiftKey: true })).toBe(false);
  });
});
