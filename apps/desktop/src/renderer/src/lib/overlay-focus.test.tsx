// @vitest-environment jsdom
import { useRef, useState, type ReactNode } from 'react';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { resetOverlayFocusForTests, useOverlayFocus } from './overlay-focus';

function Layer({
  onEscape,
  children,
  testId,
}: {
  onEscape: () => void;
  children: ReactNode;
  testId: string;
}): ReactNode {
  const ref = useRef<HTMLDivElement>(null);
  useOverlayFocus({ active: true, containerRef: ref, onEscape });
  return (
    <div ref={ref} tabIndex={-1} data-testid={testId}>
      {children}
    </div>
  );
}

function SingleHarness(): ReactNode {
  const [open, setOpen] = useState(false);
  return (
    <div>
      <div data-testid="background">
        <button type="button" onClick={() => setOpen(true)}>
          Open layer
        </button>
        <button type="button">Background action</button>
      </div>
      {open ? (
        <Layer testId="layer" onEscape={() => setOpen(false)}>
          <button type="button">First</button>
          <button type="button">Last</button>
        </Layer>
      ) : null}
    </div>
  );
}

function NestedHarness(): ReactNode {
  const [outer, setOuter] = useState(false);
  const [inner, setInner] = useState(false);
  return (
    <div>
      <div data-testid="background">
        <button type="button" onClick={() => setOuter(true)}>
          Open outer
        </button>
      </div>
      {outer ? (
        <Layer testId="outer" onEscape={() => setOuter(false)}>
          <button type="button">Outer action</button>
          <button type="button" onClick={() => setInner(true)}>
            Open inner
          </button>
          {inner ? (
            <Layer testId="inner" onEscape={() => setInner(false)}>
              <button type="button">Inner action</button>
            </Layer>
          ) : null}
        </Layer>
      ) : null}
    </div>
  );
}

afterEach(() => {
  cleanup();
  resetOverlayFocusForTests();
});

describe('useOverlayFocus', () => {
  it('focuses inside, inerts the background, traps Tab, closes on Escape and restores focus', async () => {
    render(<SingleHarness />);
    const trigger = screen.getByRole('button', { name: 'Open layer' });
    trigger.focus();
    fireEvent.click(trigger);

    const first = await screen.findByRole('button', { name: 'First' });
    const last = screen.getByRole('button', { name: 'Last' });
    expect(document.activeElement).toBe(first);
    const background = screen.getByTestId('background');
    expect(background.hasAttribute('inert')).toBe(true);
    expect(background.getAttribute('aria-hidden')).toBe('true');

    last.focus();
    const tab = new KeyboardEvent('keydown', { key: 'Tab', bubbles: true, cancelable: true });
    fireEvent(document, tab);
    expect(tab.defaultPrevented).toBe(true);
    expect(document.activeElement).toBe(first);

    first.focus();
    const shiftTab = new KeyboardEvent('keydown', {
      key: 'Tab',
      shiftKey: true,
      bubbles: true,
      cancelable: true,
    });
    fireEvent(document, shiftTab);
    expect(shiftTab.defaultPrevented).toBe(true);
    expect(document.activeElement).toBe(last);

    fireEvent.keyDown(document, { key: 'Escape' });
    await waitFor(() => expect(screen.queryByTestId('layer')).toBeNull());
    expect(document.activeElement).toBe(trigger);
    expect(background.hasAttribute('inert')).toBe(false);
    expect(background.getAttribute('aria-hidden')).toBeNull();
  });

  it('closes only the top layer on Escape and restores focus through nested layers', async () => {
    render(<NestedHarness />);
    const trigger = screen.getByRole('button', { name: 'Open outer' });
    trigger.focus();
    fireEvent.click(trigger);

    const outer = await screen.findByTestId('outer');
    expect(outer.contains(document.activeElement)).toBe(true);
    const openInner = screen.getByRole('button', { name: 'Open inner' });
    openInner.focus();
    fireEvent.click(openInner);

    const inner = await screen.findByTestId('inner');
    expect(inner.contains(document.activeElement)).toBe(true);
    fireEvent.keyDown(document, { key: 'Escape' });
    await waitFor(() => expect(screen.queryByTestId('inner')).toBeNull());
    expect(screen.getByTestId('outer')).toBeTruthy();
    expect(document.activeElement).toBe(openInner);

    fireEvent.keyDown(document, { key: 'Escape' });
    await waitFor(() => expect(screen.queryByTestId('outer')).toBeNull());
    expect(document.activeElement).toBe(trigger);
  });

  it('ignores Escape while an IME composition is active', () => {
    const onEscape = vi.fn();
    render(<Layer testId="layer" onEscape={onEscape}><button type="button">Inside</button></Layer>);
    fireEvent.keyDown(document, { key: 'Escape', isComposing: true });
    expect(onEscape).not.toHaveBeenCalled();
  });
});
