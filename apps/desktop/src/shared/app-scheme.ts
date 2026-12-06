/**
 * The privileged scheme the production renderer is served from (`SECURITY.md` §4.1 E5).
 *
 * `loadFile()` gives the renderer `file://`, whose origin is the opaque `null`: `'self'` in a CSP
 * then matches nothing, `Origin: null` is sent to every CORS-enabled endpoint, and any two local
 * documents share the same origin. A registered `standard` + `secure` scheme fixes all three and
 * costs one handler (`main/protocol.ts`).
 */
export const APP_SCHEME = 'app';
export const APP_HOST = 'berrydisco';
export const APP_ORIGIN = `${APP_SCHEME}://${APP_HOST}`;
export const APP_URL = `${APP_ORIGIN}/index.html`;

/**
 * Origins whose documents count as "the app": the packaged renderer, plus the Vite dev server in
 * `electron-vite dev`. Everything else is a foreign document — for navigation (E2), for IPC
 * senders (E8) and for the external-link bridge (E7).
 */
export function rendererOrigins(): string[] {
  const origins = [APP_ORIGIN];
  const devUrl = process.env.ELECTRON_RENDERER_URL;
  if (devUrl) {
    try {
      origins.push(new URL(devUrl).origin);
    } catch {
      // A malformed dev URL is not an origin; the packaged origin stays the only one.
    }
  }
  return origins;
}
