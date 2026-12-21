/**
 * Global keyboard shortcuts for the desktop shell (`design/DESIGN.md` §6.1).
 *
 * The decision is pure so it can be tested without mounting the shell: `Space` is
 * Play/Pause everywhere except while a text field, textarea, select or contentEditable
 * element has focus (an input owns its own Space), and media keys always drive the
 * transport even when that focus is in a field.
 */

export type TransportShortcut = 'toggle' | 'next' | 'previous' | 'stop';

export type LetterShortcut = 'queue' | 'upload';

export interface ShortcutEvent {
  code?: string;
  key?: string;
  altKey?: boolean;
  metaKey?: boolean;
  ctrlKey?: boolean;
  shiftKey?: boolean;
  repeat?: boolean;
  isComposing?: boolean;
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

/** Media keys are mapped on their own so the shell can skip the DOM fallback when MediaSession exists. */
export function mediaShortcutForEvent(event: ShortcutEvent): TransportShortcut | null {
  if (event.repeat) return null;
  if (event.key === undefined) return null;
  return MEDIA_KEYS[event.key] ?? null;
}

export function shortcutForEvent(event: ShortcutEvent): TransportShortcut | null {
  if (event.repeat) return null;
  const media = mediaShortcutForEvent(event);
  if (media !== null) return media;
  if (event.isComposing) return null;
  if (isTextInputTarget(event.target)) return null;
  if (event.altKey || event.metaKey || event.ctrlKey || event.shiftKey) return null;
  if (event.code === 'Space') return 'toggle';
  return null;
}

/** `Q`/`U` obey the same text-input, modifier, repeat and composition guards as `Space`. */
export function letterShortcutForEvent(event: ShortcutEvent): LetterShortcut | null {
  if (event.repeat || event.isComposing) return null;
  if (isTextInputTarget(event.target)) return null;
  if (event.altKey || event.metaKey || event.ctrlKey || event.shiftKey) return null;
  if (event.key === 'q' || event.key === 'Q') return 'queue';
  if (event.key === 'u' || event.key === 'U') return 'upload';
  return null;
}
