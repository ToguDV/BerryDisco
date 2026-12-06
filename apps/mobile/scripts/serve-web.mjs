#!/usr/bin/env node
/**
 * Static server for the exported web build.
 *
 * The screenshot harness needs two things a file:// URL cannot give it: SPA history fallback
 * (`/library` is a client route, not a file) and a real origin, because the app talks to the
 * server origin the user configured and the harness intercepts those requests by URL.
 *
 * Not shipped anywhere; it exists so the design gate is one command with no emulator.
 */
import { createServer } from 'node:http';
import { readFile, stat } from 'node:fs/promises';
import { extname, join, normalize, resolve } from 'node:path';

const root = resolve(process.cwd(), 'dist-web');
const port = Number(process.env.PORT ?? 4173);
const host = process.env.HOST ?? '127.0.0.1';

const types = new Map([
  ['.html', 'text/html; charset=utf-8'],
  ['.js', 'text/javascript; charset=utf-8'],
  ['.css', 'text/css; charset=utf-8'],
  ['.json', 'application/json; charset=utf-8'],
  ['.png', 'image/png'],
  ['.jpg', 'image/jpeg'],
  ['.jpeg', 'image/jpeg'],
  ['.svg', 'image/svg+xml'],
  ['.woff2', 'font/woff2'],
  ['.ttf', 'font/ttf'],
  ['.ico', 'image/x-icon'],
  ['.map', 'application/json; charset=utf-8'],
]);

async function send(file, response) {
  const body = await readFile(file);
  response.writeHead(200, {
    'content-type': types.get(extname(file)) ?? 'application/octet-stream',
    'cache-control': 'no-store',
    'content-length': body.length,
  });
  response.end(body);
}

const server = createServer(async (request, response) => {
  const url = new URL(request.url ?? '/', `http://${host}:${port}`);
  const relative = normalize(decodeURIComponent(url.pathname)).replace(/^([/\\])+/, '');
  const candidate = join(root, relative);
  if (!candidate.startsWith(root)) {
    response.writeHead(403).end();
    return;
  }
  try {
    const info = await stat(candidate);
    if (info.isFile()) return await send(candidate, response);
  } catch {
    // fall through to the SPA entry point
  }
  try {
    return await send(join(root, 'index.html'), response);
  } catch {
    response.writeHead(404).end('Run `pnpm web:build` first.');
  }
});

server.listen(port, host, () => {
  process.stdout.write(`web: http://${host}:${port} (dist-web)\n`);
});
