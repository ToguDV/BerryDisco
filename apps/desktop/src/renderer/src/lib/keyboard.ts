/**
 * Global keyboard shortcuts for the desktop shell (`design/DESIGN.md` §6.1).
 *
 * The decision is pure so it can be tested without mounting the shell: `Space` is
 * Play/Pause everywhere except while a text field, textarea, select or contentEditable
 * element has focus (an input owns its own Space), and media keys always drive the
 * transport even when that focus is in a field.
 */

export type TransportShortcut = 'toggle' | 'next' | 'previous' | 'stop';

export interface ShortcutEvent {
  code?: string;
  key?: string;
  altKey?: boolean;
  metaKey?: boolean;
  repeat?: boolean;
  target: EventTarget | null;
}

const MEDIA_KEYS: Readonly<Record<string, TransportShortcut>> = {
  MediaPlayPause: 'toggle',
  MediaTrackNext: 'next',
  MediaTrackPrevious: 'previous',
  MediaStop: 'stop',
};

export function isTextInputTarget(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false;
  const tag = target.tagName.toLowerCase();
  if (tag === 'input' || tag === 'textarea' || tag === 'select') return true;
  if (target.isContentEditable) return true;
  const editable = target.closest('[contenteditable]');
  return editable !== null && editable.getAttribute('contenteditable') !== 'false';
}

export function shortcutForEvent(event: ShortcutEvent): TransportShortcut | null {
  if (event.repeat) return null;
  if (event.key !== undefined) {
    const media = MEDIA_KEYS[event.key];
    if (media !== undefined) return media;
  }
  if (isTextInputTarget(event.target)) return null;
  if (event.altKey || event.metaKey) return null;
  if (event.code === 'Space') return 'toggle';
  return null;
}
