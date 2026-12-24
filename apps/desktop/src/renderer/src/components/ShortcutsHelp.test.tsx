// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { ShortcutsHelp } from './ShortcutsHelp';
import { useUi } from '../store/ui';
import { resetOverlayFocusForTests } from '../lib/overlay-focus';

beforeEach(() => {
  useUi.setState({ helpOpen: false });
});

afterEach(() => {
  cleanup();
  resetOverlayFocusForTests();
  useUi.setState({ helpOpen: false });
});

describe('ShortcutsHelp', () => {
  it('opens as an accessible dialog listing the real shortcuts, traps focus and closes on Escape', () => {
    render(
      <>
        <button type="button">Trigger</button>
        <ShortcutsHelp />
      </>,
    );
    const trigger = screen.getByRole('button', { name: 'Trigger' });
    trigger.focus();
    act(() => useUi.getState().openHelp());

    const dialog = screen.getByRole('dialog', { name: 'Keyboard shortcuts' });
    expect(dialog.contains(document.activeElement)).toBe(true);
    expect(screen.getByText('Play / pause')).toBeTruthy();
    expect(screen.getByText('Toggle focused row in selection')).toBeTruthy();
    expect(screen.getByText('Focus search and select its query')).toBeTruthy();
    expect(screen.getByText('Open or close the command palette')).toBeTruthy();
    expect(screen.getByText('Select all loaded rows')).toBeTruthy();
    expect(screen.getByText('Open or close the Now Playing overlay and queue')).toBeTruthy();
    expect(screen.getByText('Open or close keyboard shortcuts')).toBeTruthy();
    expect(screen.getByText('Tab / Shift + Tab')).toBeTruthy();
    expect(screen.getByText('Move focus; trapped inside overlays')).toBeTruthy();
    expect(screen.getByText('OS media controls')).toBeTruthy();

    fireEvent.keyDown(document, { key: 'Escape' });
    expect(useUi.getState().helpOpen).toBe(false);
    expect(document.activeElement).toBe(trigger);
  });
});
