/**
 * URL policy for the two places the renderer can ask the operating system to do something
 * (`SECURITY.md` §4.1 E2, E7, E8). Pure functions, no `electron` import, so the policy is
 * unit-tested directly instead of through a running window.
 */

/** IPC channel for "the user clicked an external link"; main validates before opening it. */
export const openExternalChannel = 'berry:shell:open-external';

/** Longest URL the policy will look at. Longer ones are rejected, not truncated. */
const MAX_URL_LENGTH = 2048;

/**
 * `https://host[:port]` for a candidate, or `null` when the candidate is not a plain HTTPS URL.
 *
 * Rejected on purpose: any other scheme (`http:`, `file:`, `javascript:`, `data:`, custom
 * handlers), and any URL carrying credentials, because `shell.openExternal` would hand those to
 * the OS handler verbatim.
 */
export function httpsOrigin(candidate: string): string | null {
  if (candidate.length === 0 || candidate.length > MAX_URL_LENGTH) return null;
  let url: URL;
  try {
    url = new URL(candidate);
  } catch {
    return null;
  }
  if (url.protocol !== 'https:') return null;
  if (url.username !== '' || url.password !== '') return null;
  if (url.hostname === '') return null;
  return url.origin;
}

/**
 * True when `candidate` may be handed to `shell.openExternal`: HTTPS, no credentials, and inside
 * the allow-list. The allow-list is the configured server origin and nothing else, so a
 * compromised renderer cannot turn the desktop client into a launcher for arbitrary sites.
 */
export function isAllowedExternalUrl(
  candidate: string,
  allowedOrigins: readonly string[],
): boolean {
  const origin = httpsOrigin(candidate);
  if (origin === null) return false;
  return allowedOrigins.some((allowed) => httpsOrigin(allowed) === origin);
}

/**
 * True when `candidate` is a document of this app (the packaged `app://` renderer or the dev
 * server). Navigation anywhere else is cancelled (E2): the window has one document for its whole
 * life, so a renderer that navigates cannot become an external page inside a privileged shell.
 */
export function isAppUrl(candidate: string, appOrigins: readonly string[]): boolean {
  if (candidate.length === 0 || candidate.length > MAX_URL_LENGTH) return false;
  let url: URL;
  try {
    url = new URL(candidate);
  } catch {
    return false;
  }
  return appOrigins.some((origin) => {
    try {
      const allowed = new URL(origin);
      // Scheme + host (host carries the port), not `URL.origin`: a non-special scheme such as
      // `app:` has the opaque origin `"null"` in the WHATWG URL parser, which would match every
      // other opaque origin — `file:` and `about:blank` included.
      return allowed.protocol === url.protocol && allowed.host === url.host;
    } catch {
      return false;
    }
  });
}

/**
 * True when an IPC sender frame belongs to the app (E8). `about:blank`, a `file://` document and
 * the previous default of trusting anything that starts with `file://` are all refused.
 */
export function isTrustedRendererUrl(senderUrl: string, appOrigins: readonly string[]): boolean {
  return isAppUrl(senderUrl, appOrigins);
}
