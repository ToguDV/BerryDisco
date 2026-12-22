import { ipcRenderer } from 'electron';
import { openExternalChannel } from '../shared/external-links.js';

/**
 * External links, with the gesture the main process cannot see (`SECURITY.md` §4.1 E7).
 *
 * `will-navigate` and `setWindowOpenHandler` receive no user-activation bit, so "only on a user
 * gesture" cannot be asserted from main. The preload runs in an isolated world with DOM access,
 * which is exactly where a trusted click is observable: the listener is a capture-phase
 * (`useCapture`) listener on `window`, so it runs before the page's own handlers and before the
 * default navigation, and it forwards the URL to main, which owns the allow-list.
 *
 * Two preconditions, both unfakeable from page script:
 * * `event.isTrusted` — a synthetic `element.click()` or a dispatched event is ignored;
 * * `navigator.userActivation.isActive` — a click handler that fires outside a user gesture
 *   (a timer, a promise continuation) is ignored.
 *
 * Nothing here decides whether the URL is acceptable; that is `main/links.ts`.
 */
export function installExternalLinkInterceptor(): void {
  window.addEventListener(
    'click',
    (event: MouseEvent) => {
      if (!event.isTrusted || event.defaultPrevented || event.button !== 0) return;
      const activation = navigator.userActivation;
      if (activation && !activation.isActive) return;

      const target = event.target;
      if (!(target instanceof Element)) return;
      const anchor = target.closest('a[href]');
      if (!(anchor instanceof HTMLAnchorElement)) return;
      const href = anchor.href;
      const lower = href.toLowerCase();
      if (!lower.startsWith('https://') && !lower.startsWith('http://')) return;
      // In-app navigation (React Router links) resolves to the app's own origin — in dev that is
      // `http://localhost:…` — and must reach the router, never the external-link allow-list.
      try {
        if (new URL(href).origin === window.location.origin) return;
      } catch {
        return;
      }

      // The app never renders the target document in its own window (E2); the click is done.
      event.preventDefault();
      void ipcRenderer.invoke(openExternalChannel, anchor.href).catch(() => undefined);
    },
    true,
  );
}
