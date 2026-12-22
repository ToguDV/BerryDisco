import { ipcMain, shell } from 'electron';
import {
  isAllowedEnrichmentLinkUrl,
  isAllowedExternalUrl,
  isTrustedRendererUrl,
  openExternalChannel,
} from '../shared/external-links.js';
import type { GuardContext } from './security.js';

/**
 * The only path from the renderer to `shell.openExternal` (`SECURITY.md` §4.1 E7).
 *
 * The old behaviour was worse than it looked: `will-navigate` handed *any* `https:` URL the
 * renderer asked for to the operating system's default browser, so one injected
 * `location.href = …` turned the client into a URL launcher for whatever page an attacker likes,
 * with the user's mail client and password manager trusting the request because it came from an
 * app they installed.
 *
 * Now: the request is an explicit IPC message from an in-app frame, raised by a click the preload
 * saw (`isTrusted`, with an active user activation — a script cannot forge either), and main
 * re-checks both the sender and the target. The allow-list is the configured server origin, so
 * the worst case is "the renderer opened the user's own server in a browser".
 */
export function registerExternalLinkHandler(context: GuardContext): void {
  ipcMain.handle(openExternalChannel, async (event, candidate: unknown) => {
    const senderUrl = event.senderFrame?.url ?? '';
    if (!isTrustedRendererUrl(senderUrl, context.appOrigins())) return false;
    if (typeof candidate !== 'string') return false;
    if (
      !isAllowedExternalUrl(candidate, context.serverOrigins()) &&
      !isAllowedEnrichmentLinkUrl(candidate)
    ) {
      return false;
    }
    await shell.openExternal(candidate);
    return true;
  });
}
