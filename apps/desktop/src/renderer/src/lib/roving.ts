/**
 * Roving row navigation for the desktop tables (`design/DESIGN.md` §6.1, §6.2):
 * one tab stop per table, arrow keys move focus, Home/End jump to the ends, and
 * PageUp/PageDown move one 14-row viewport. Pure so both tables and the tests share
 * the exact key model.
 */

export const ROW_PAGE_SIZE = 14;

export type RowNavigationKey =
  | 'ArrowUp'
  | 'ArrowDown'
  | 'Home'
  | 'End'
  | 'PageUp'
  | 'PageDown';

export function nextRowIndex(
  key: string,
  current: number,
  count: number,
  pageSize: number = ROW_PAGE_SIZE,
): number | null {
  if (count <= 0) return null;
  const clamped = Math.max(0, Math.min(current, count - 1));
  switch (key) {
    case 'ArrowUp':
      return Math.max(0, clamped - 1);
    case 'ArrowDown':
      return Math.min(count - 1, clamped + 1);
    case 'Home':
      return 0;
    case 'End':
      return count - 1;
    case 'PageUp':
      return Math.max(0, clamped - pageSize);
    case 'PageDown':
      return Math.min(count - 1, clamped + pageSize);
    default:
      return null;
  }
}

/** `Shift+Space` and `Ctrl/Cmd+Space` toggle one focused row without commandeering transport Space. */
export function isRowSelectionKey(event: {
  code?: string;
  key?: string;
  shiftKey?: boolean;
  ctrlKey?: boolean;
  metaKey?: boolean;
  altKey?: boolean;
}): boolean {
  const isSpace = event.code === 'Space' || event.key === ' ';
  if (!isSpace || event.altKey) return false;
  const modifier = event.shiftKey === true || event.ctrlKey === true || event.metaKey === true;
  return modifier;
}
