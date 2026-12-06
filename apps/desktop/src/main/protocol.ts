import { readFile } from 'node:fs/promises';
import { extname, join, normalize, resolve, sep } from 'node:path';
import { protocol } from 'electron';
import { APP_HOST, APP_SCHEME } from '../shared/app-scheme.js';
import { PRODUCTION_CSP } from '../shared/csp.js';

/**
 * The renderer's privileged scheme (`SECURITY.md` §4.1 E5).
 *
 * `standard` gives the scheme a real origin and makes it subject to the same-origin rules the
 * renderer's module graph expects; `secure` puts it in the trustworthy-origins set so CSP,
 * `crypto.subtle` and storage APIs behave as they do on `https:`; `supportFetchAPI` lets the
 * renderer fetch its own assets; `stream` keeps range requests working if a future asset needs
 * them.
 *
 * Must be called before `app.whenReady()`: Electron refuses to register privileges later.
 */
export function registerAppScheme(): void {
  protocol.registerSchemesAsPrivileged([
    {
      scheme: APP_SCHEME,
      privileges: {
        standard: true,
        secure: true,
        supportFetchAPI: true,
        stream: true,
      },
    },
  ]);
}

const MIME: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.woff': 'font/woff',
  '.woff2': 'font/woff2',
  '.map': 'application/json; charset=utf-8',
};

/**
 * Serves `out/renderer` under `app://berrydisco/`.
 *
 * Two rules: the path is resolved inside the bundle root and nowhere else (a `..` segment or an
 * encoded variant answers 404 rather than reading the filesystem), and every response carries the
 * shipped CSP as a header, so the policy holds even if the document's `<meta>` tag is removed.
 */
export function serveRenderer(root: string): void {
  const base = resolve(root);
  protocol.handle(APP_SCHEME, async (request) => {
    try {
      const url = new URL(request.url);
      if (url.host !== APP_HOST) return new Response('not found', { status: 404 });
      let pathname = decodeURIComponent(url.pathname);
      if (pathname === '' || pathname === '/') pathname = '/index.html';
      const filePath = normalize(join(base, pathname));
      if (filePath !== base && !filePath.startsWith(base + sep)) {
        return new Response('not found', { status: 404 });
      }
      const body = await readFile(filePath);
      return new Response(body, {
        status: 200,
        headers: {
          'content-type': MIME[extname(filePath).toLowerCase()] ?? 'application/octet-stream',
          'content-security-policy': PRODUCTION_CSP,
          'x-content-type-options': 'nosniff',
          'cache-control': 'no-cache',
        },
      });
    } catch {
      return new Response('not found', { status: 404 });
    }
  });
}
