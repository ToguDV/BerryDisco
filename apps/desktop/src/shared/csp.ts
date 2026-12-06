/**
 * The renderer's Content-Security-Policy, in one place (`SECURITY.md` §4.1 E6).
 *
 * Two consumers must agree, so neither owns the string: `electron.vite.config.ts` injects it into
 * `index.html` as a `<meta>` tag at build time, and `main/protocol.ts` repeats it as a
 * `Content-Security-Policy` response header on every `app://` response. The header covers
 * directives a `<meta>` tag cannot (`frame-ancestors`, `report-uri`) and survives a renderer that
 * replaces its own `<head>`; the meta tag keeps the policy visible in the bundle.
 *
 * The loopback origin is deliberate: the audio element and the cover images are fed by the media
 * proxy in `main/stream-proxy.ts`, which is how the access token stays out of the player
 * (E12). No other network origin is reachable, because the renderer's HTTP goes through IPC.
 */

const LOOPBACK = 'http://127.0.0.1:*';

export const PRODUCTION_CSP = [
  // Nothing is permitted by default: no frames, no workers, no plugin content, no manifest.
  "default-src 'none'",
  // The bundle is local, hashed and static. No inline script, no eval, no remote script.
  "script-src 'self'",
  // `tokens.css` and `styles.css` ship as files. React writes the upload progress width through
  // the CSSOM (`element.style`), which CSP does not govern, so `'unsafe-inline'` is unnecessary.
  "style-src 'self'",
  // Covers come from the loopback proxy; `data:` is the inline placeholder in `Artwork.tsx`.
  `img-src 'self' data: ${LOOPBACK}`,
  // Audio only from the loopback proxy: no `blob:`, no `file:`, no remote stream (E12).
  `media-src ${LOOPBACK}`,
  // The renderer opens no sockets; every API call is an IPC message handled in main.
  "connect-src 'self'",
  "font-src 'self'",
  "object-src 'none'",
  "base-uri 'none'",
  "form-action 'none'",
  "frame-ancestors 'none'",
].join('; ');

/**
 * Development only, never shipped. `electron-vite dev` serves the renderer from the Vite dev
 * server, which injects `<style>` elements and a WebSocket for HMR, and React's dev build (with
 * the refresh runtime) needs `'unsafe-inline'` for its own injected script.
 */
export const DEVELOPMENT_CSP = [
  "default-src 'self'",
  "script-src 'self' 'unsafe-inline'",
  "style-src 'self' 'unsafe-inline'",
  `img-src 'self' data: ${LOOPBACK} http://localhost:*`,
  `media-src ${LOOPBACK} http://localhost:*`,
  "connect-src 'self' ws://localhost:* http://localhost:*",
  "font-src 'self' data:",
  "object-src 'none'",
  "base-uri 'none'",
  "form-action 'none'",
  "frame-ancestors 'none'",
].join('; ');
