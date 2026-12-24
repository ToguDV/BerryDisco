// @vitest-environment jsdom
import { describe, expect, it } from 'vitest';
import {
  isFormControlTarget,
  isTextInputTarget,
  letterShortcutForEvent,
  mediaShortcutForEvent,
  shortcutForEvent,
  type ShortcutEvent,
} from './keyboard';

function event(
  target: EventTarget | null,
  overrides: Partial<ShortcutEvent> = {},
): ShortcutEvent {
  return { code: '', key: '', target, ...overrides };
}

function element<K extends keyof HTMLElementTagNameMap>(tag: K): HTMLElementTagNameMap[K] {
  return document.createElement(tag);
}

describe('isTextInputTarget', () => {
  it('claims text fields, textareas, selects and contentEditable hosts', () => {
    expect(isTextInputTarget(element('input'))).toBe(true);
    expect(isTextInputTarget(element('textarea'))).toBe(true);
    expect(isTextInputTarget(element('select'))).toBe(true);
    const editable = element('div');
    editable.setAttribute('contenteditable', 'true');
    expect(isTextInputTarget(editable)).toBe(true);
  });

  it('leaves buttons, links, rows and the document body to the shortcuts', () => {
    expect(isTextInputTarget(element('button'))).toBe(false);
    expect(isTextInputTarget(element('a'))).toBe(false);
    expect(isTextInputTarget(element('tr'))).toBe(false);
    expect(isTextInputTarget(document.body)).toBe(false);
    expect(isTextInputTarget(null)).toBe(false);
  });

  it('does not classify range sliders or other non-text inputs as text fields', () => {
    for (const type of ['range', 'checkbox', 'radio', 'button', 'file', 'color', 'hidden']) {
      const input = element('input');
      input.setAttribute('type', type);
      expect(isTextInputTarget(input)).toBe(false);
      expect(isFormControlTarget(input)).toBe(true);
    }
    const email = element('input');
    email.setAttribute('type', 'email');
    expect(isTextInputTarget(email)).toBe(true);
  });
});

describe('shortcutForEvent', () => {
  it('maps Space to toggle for a button or link without letting it activate', () => {
    expect(shortcutForEvent(event(element('button'), { code: 'Space', key: ' ' }))).toBe('toggle');
    expect(shortcutForEvent(event(element('a'), { code: 'Space', key: ' ' }))).toBe('toggle');
    expect(shortcutForEvent(event(document.body, { code: 'Space', key: ' ' }))).toBe('toggle');
  });

  it('claims Space from a range slider so transport stays reachable on the seek/volume sliders', () => {
    const range = element('input');
    range.setAttribute('type', 'range');
    expect(shortcutForEvent(event(range, { code: 'Space', key: ' ' }))).toBe('toggle');
  });

  it('leaves Space to native checkbox/radio/file/colour input activation', () => {
    for (const type of ['checkbox', 'radio', 'file', 'color']) {
      const input = element('input');
      input.setAttribute('type', type);
      expect(shortcutForEvent(event(input, { code: 'Space', key: ' ' }))).toBeNull();
    }
  });

  it('never claims Space from a text input, textarea, select or contentEditable', () => {
    const editable = element('div');
    editable.setAttribute('contenteditable', 'true');
    for (const target of [
      element('input'),
      element('textarea'),
      element('select'),
      editable,
    ]) {
      expect(shortcutForEvent(event(target, { code: 'Space', key: ' ' }))).toBeNull();
    }
  });

  it('ignores Space with alt/meta/ctrl/shift held and every repeated key', () => {
    expect(
      shortcutForEvent(event(element('button'), { code: 'Space', key: ' ', altKey: true })),
    ).toBeNull();
    expect(
      shortcutForEvent(event(element('button'), { code: 'Space', key: ' ', metaKey: true })),
    ).toBeNull();
    expect(
      shortcutForEvent(event(element('button'), { code: 'Space', key: ' ', ctrlKey: true })),
    ).toBeNull();
    expect(
      shortcutForEvent(event(element('button'), { code: 'Space', key: ' ', shiftKey: true })),
    ).toBeNull();
    expect(
      shortcutForEvent(event(document.body, { code: 'Space', key: ' ', repeat: true })),
    ).toBeNull();
  });

  it('ignores Space while an IME composition is active', () => {
    expect(
      shortcutForEvent(
        event(element('button'), { code: 'Space', key: ' ', isComposing: true }),
      ),
    ).toBeNull();
  });

  it('drives the transport from media keys even while a text input has focus', () => {
    const input = element('input');
    expect(shortcutForEvent(event(input, { key: 'MediaPlayPause' }))).toBe('toggle');
    expect(shortcutForEvent(event(input, { key: 'MediaTrackNext' }))).toBe('next');
    expect(shortcutForEvent(event(input, { key: 'MediaTrackPrevious' }))).toBe('previous');
    expect(shortcutForEvent(event(input, { key: 'MediaStop' }))).toBe('stop');
  });

  it('ignores repeated media keys and non-transport keys', () => {
    expect(shortcutForEvent(event(document.body, { key: 'MediaPlayPause', repeat: true }))).toBeNull();
    expect(shortcutForEvent(event(document.body, { key: 'q', code: 'KeyQ' }))).toBeNull();
    expect(shortcutForEvent(event(document.body, { key: 'Escape', code: 'Escape' }))).toBeNull();
  });

  it('maps media keys on their own so the shell can prefer MediaSession', () => {
    expect(mediaShortcutForEvent(event(element('input'), { key: 'MediaPlayPause' }))).toBe('toggle');
    expect(mediaShortcutForEvent(event(document.body, { key: 'MediaTrackNext' }))).toBe('next');
    expect(mediaShortcutForEvent(event(document.body, { key: 'Space', code: 'Space' }))).toBeNull();
    expect(mediaShortcutForEvent(event(document.body, { key: 'MediaStop', repeat: true }))).toBeNull();
  });
});

describe('letterShortcutForEvent', () => {
  it('maps plain q/u regardless of case and refuses modifiers, repeats and composition', () => {
    expect(letterShortcutForEvent(event(document.body, { key: 'q' }))).toBe('queue');
    expect(letterShortcutForEvent(event(document.body, { key: 'Q' }))).toBe('queue');
    expect(letterShortcutForEvent(event(document.body, { key: 'u' }))).toBe('upload');
    expect(letterShortcutForEvent(event(document.body, { key: 'U' }))).toBe('upload');
    expect(letterShortcutForEvent(event(document.body, { key: 'q', ctrlKey: true }))).toBeNull();
    expect(letterShortcutForEvent(event(document.body, { key: 'u', shiftKey: true }))).toBeNull();
    expect(letterShortcutForEvent(event(document.body, { key: 'q', repeat: true }))).toBeNull();
    expect(letterShortcutForEvent(event(document.body, { key: 'u', isComposing: true }))).toBeNull();
  });

  it('never claims q/u from a text input', () => {
    expect(letterShortcutForEvent(event(element('input'), { key: 'q' }))).toBeNull();
    expect(letterShortcutForEvent(event(element('textarea'), { key: 'u' }))).toBeNull();
  });

  it('never claims q/u from a range slider, checkbox or select either', () => {
    const range = element('input');
    range.setAttribute('type', 'range');
    const checkbox = element('input');
    checkbox.setAttribute('type', 'checkbox');
    expect(letterShortcutForEvent(event(range, { key: 'q' }))).toBeNull();
    expect(letterShortcutForEvent(event(checkbox, { key: 'u' }))).toBeNull();
    expect(letterShortcutForEvent(event(element('select'), { key: 'q' }))).toBeNull();
  });
});
