// @vitest-environment jsdom
import { beforeEach, describe, expect, it, vi } from 'vitest';

const electron = vi.hoisted(() => ({
  invoke: vi.fn(async () => true),
}));

vi.mock('electron', () => ({
  ipcRenderer: { invoke: electron.invoke },
}));

import { installExternalLinkInterceptor } from './links.js';
import { openExternalChannel } from '../shared/external-links.js';

type ClickListener = (event: MouseEvent) => void;
let listener: ClickListener | null = null;

beforeEach(() => {
  electron.invoke.mockClear();
  listener = null;
  vi.spyOn(window, 'addEventListener').mockImplementation((type, handler) => {
    if (type === 'click') listener = handler as ClickListener;
  });
  installExternalLinkInterceptor();
  if (!listener) throw new Error('external link interceptor was not installed');
});

function click(
  anchor: HTMLAnchorElement,
  options: { trusted?: boolean; active?: boolean; button?: number } = {},
): { prevented: boolean } {
  Object.defineProperty(navigator, 'userActivation', {
    configurable: true,
    value: { isActive: options.active ?? true },
  });
  let prevented = false;
  const event = {
    isTrusted: options.trusted ?? true,
    defaultPrevented: false,
    button: options.button ?? 0,
    target: anchor,
    preventDefault(): void {
      prevented = true;
    },
  } as unknown as MouseEvent;
  listener!(event);
  return { prevented };
}

function anchor(href: string): HTMLAnchorElement {
  const element = document.createElement('a');
  element.setAttribute('href', href);
  return element;
}

describe('installExternalLinkInterceptor', () => {
  it('forwards trusted http/https clicks to the main allow-list and prevents navigation', () => {
    for (const href of [
      'https://en.wikipedia.org/wiki/Aphex_Twin',
      'http://www.aphextwin.com/',
    ]) {
      const result = click(anchor(href));
      expect(result.prevented, href).toBe(true);
      expect(electron.invoke, href).toHaveBeenCalledWith(openExternalChannel, href);
    }
    expect(electron.invoke).toHaveBeenCalledTimes(2);
  });

  it('ignores non-http schemes, synthetic clicks and inactive user activation', () => {
    expect(click(anchor('mailto:ops@example.com')).prevented).toBe(false);
    expect(click(anchor('javascript:alert(1)')).prevented).toBe(false);
    expect(click(anchor('https://en.wikipedia.org/wiki/X'), { trusted: false }).prevented).toBe(
      false,
    );
    expect(click(anchor('https://en.wikipedia.org/wiki/X'), { active: false }).prevented).toBe(
      false,
    );
    expect(click(anchor('https://en.wikipedia.org/wiki/X'), { button: 2 }).prevented).toBe(false);
    expect(electron.invoke).not.toHaveBeenCalled();
  });

  it('leaves in-app navigation on the app origin to the router (dev server is http://)', () => {
    for (const href of [
      `${window.location.origin}/albums`,
      `${window.location.origin}/artists/123`,
      `${window.location.origin}/tracks?sort=title`,
      '#/needs-review',
    ]) {
      const result = click(anchor(href));
      expect(result.prevented, href).toBe(false);
    }
    expect(electron.invoke).not.toHaveBeenCalled();
  });
});
