export type ServerOrigin = {
  /** Scheme + host + port, no trailing slash, no path. */
  origin: string;
  /** `origin + /api/v1`. */
  apiBaseUrl: string;
};

const API_PATH = '/api/v1';

/**
 * Parses what the user typed into the only two shapes the client needs.
 *
 * Rules, carried over from the Flutter client:
 *  - `http` and `https` only;
 *  - the path, query and fragment are dropped (a "server address" is not a URL to a folder);
 *  - the stored value never has a trailing slash, so equality is a string equality.
 *
 * Returns `null` for anything else — the caller shows one line, never hits the network.
 */
export function parseServerOrigin(input: string): ServerOrigin | null {
  const trimmed = input.trim();
  if (!trimmed) return null;
  let url: URL;
  try {
    url = new URL(trimmed);
  } catch {
    return null;
  }
  if (url.protocol !== 'http:' && url.protocol !== 'https:') return null;
  if (!url.hostname) return null;
  const origin = url.origin;
  if (!origin || origin === 'null') return null;
  return { origin, apiBaseUrl: `${origin}${API_PATH}` };
}

export function apiBaseUrlOf(origin: string | null): string | null {
  if (!origin) return null;
  return `${origin.replace(/\/+$/, '')}${API_PATH}`;
}
