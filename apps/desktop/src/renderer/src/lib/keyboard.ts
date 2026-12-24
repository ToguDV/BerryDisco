/**
 * Global keyboard shortcuts for the desktop shell (`design/DESIGN.md` §6.1).
 *
 * The decision is pure so it can be tested without mounting the shell: `Space` is
 * Play/Pause everywhere except while a text-entry control owns Space (text inputs,
 * textarea, select, contentEditable, checkboxes/radios/file/colour inputs) and media
 * keys always drive the transport even when that focus is in a field. Range sliders
 * are not text inputs: Escape and Space still reach the shell from the volume/seek
 * controls while their native arrow/Home/End keys keep working.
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

/** Input types that are not text-entry controls. */
const NON_TEXT_INPUT_TYPES: ReadonlySet<string> = new Set([
  'range',
  'checkbox',
  'radio',
  'button',
  'submit',
  'reset',
  'file',
  'color',
  'hidden',
  'image',
]);

/** Controls that own Space themselves and must keep their native activation. */
const SPACE_OWNED_INPUT_TYPES: ReadonlySet<string> = new Set([
  'checkbox',
  'radio',
  'button',
  'submit',
  'reset',
  'file',
  'color',
  'image',
]);

function tagNameOf(target: EventTarget | null): string | null {
  if (!(target instanceof HTMLElement)) return null;
  return target.tagName.toLowerCase();
}

function inputTypeOf(target: HTMLElement): string {
  return (target.getAttribute('type') ?? 'text').toLowerCase();
}

export function isTextInputTarget(target: EventTarget | null): boolean {
  const tag = tagNameOf(target);
  if (tag === null) return false;
  const element = target as HTMLElement;
  if (tag === 'input') return !NON_TEXT_INPUT_TYPES.has(inputTypeOf(element));
  if (tag === 'textarea' || tag === 'select') return true;
  if (element.isContentEditable) return true;
  const editable = element.closest('[contenteditable]');
  return editable !== null && editable.getAttribute('contenteditable') !== 'false';
}

/** Any focusable form field, including ranges and checkboxes: single-letter shortcuts stay out. */
export function isFormControlTarget(target: EventTarget | null): boolean {
  const tag = tagNameOf(target);
  if (tag === null) return false;
  const element = target as HTMLElement;
  if (tag === 'input' || tag === 'textarea' || tag === 'select') return true;
  if (element.isContentEditable) return true;
  const editable = element.closest('[contenteditable]');
  return editable !== null && editable.getAttribute('contenteditable') !== 'false';
}

/** Checkboxes/radios/file/colour/button inputs keep native Space; ranges do not. */
export function ownsSpaceNatively(target: EventTarget | null): boolean {
  if (tagNameOf(target) !== 'input') return false;
  return SPACE_OWNED_INPUT_TYPES.has(inputTypeOf(target as HTMLElement));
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
  if (isTextInputTarget(event.target) || ownsSpaceNatively(event.target)) return null;
  if (event.altKey || event.metaKey || event.ctrlKey || event.shiftKey) return null;
  if (event.code === 'Space') return 'toggle';
  return null;
}

/** `Q`/`U` obey the same input, modifier, repeat and composition guards as `Space`. */
export function letterShortcutForEvent(event: ShortcutEvent): LetterShortcut | null {
  if (event.repeat || event.isComposing) return null;
  if (isFormControlTarget(event.target)) return null;
  if (event.altKey || event.metaKey || event.ctrlKey || event.shiftKey) return null;
  if (event.key === 'q' || event.key === 'Q') return 'queue';
  if (event.key === 'u' || event.key === 'U') return 'upload';
  return null;
}
