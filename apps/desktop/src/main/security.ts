import type { Session, WebContents } from 'electron';
import { isAppUrl } from '../shared/external-links.js';

export interface GuardContext {
  /** Documents that count as the app: the packaged `app://` renderer, plus the dev server. */
  appOrigins: () => string[];
  /** The one external site the user may be sent to: their configured server. */
  serverOrigins: () => string[];
}

/**
 * Process-wide content guards (`SECURITY.md` §4.1 E1–E3). Installed from
 * `app.on('web-contents-created')`, so it holds for the main window, any future window and any
 * `BrowserView` — not only for the one window this file's caller happens to know about.
 *
 * The renderer is assumed to be XSS-compromised: every function here is what stops a compromised
 * document from becoming a privileged window, a navigation to attacker-controlled HTML inside a
 * privileged shell, or a `<webview>` guest with a preload of the attacker's choosing.
 */
export function installWebContentsGuards(contents: WebContents, context: GuardContext): void {
  // E1: no popups. `window.open`, `target="_blank"` and shift-click all land here.
  contents.setWindowOpenHandler(() => ({ action: 'deny' }));

  // E2: the window's document never changes. `will-frame-navigate` covers subframes, which
  // `will-navigate` does not, so a nested frame cannot smuggle in a foreign document either.
  contents.on('will-navigate', (event) => {
    if (!isAppUrl(event.url, context.appOrigins())) event.preventDefault();
  });
  contents.on('will-frame-navigate', (event) => {
    if (!isAppUrl(event.url, context.appOrigins())) event.preventDefault();
  });

  // E3: no `<webview>` guests. `webviewTag` is off in the window, and this is the second lock:
  // a guest would otherwise get its own `preload` and bypass every rule above.
  contents.on('will-attach-webview', (event) => {
    event.preventDefault();
  });
}

/**
 * Session-wide permission policy (E4). Deny by default and deny explicitly, because a renderer
 * that never gets a camera, a microphone, a notification or a clipboard read has nothing to
 * abuse after an XSS.
 */
export function installSessionGuards(session: Session): void {
  session.setPermissionRequestHandler((_contents, _permission, callback) => {
    callback(false);
  });
  session.setPermissionCheckHandler(() => false);
}
