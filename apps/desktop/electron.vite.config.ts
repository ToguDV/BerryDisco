import { resolve } from 'node:path';
import { defineConfig } from 'electron-vite';
import type { Plugin } from 'vite';
import react from '@vitejs/plugin-react';

const contracts = resolve(__dirname, '../../packages/contracts/src/index.ts');

const PRODUCTION_CSP = [
  "default-src 'self'",
  "script-src 'self'",
  "style-src 'self' 'unsafe-inline'",
  "img-src 'self' data: http://127.0.0.1:*",
  "media-src http://127.0.0.1:*",
  "connect-src 'self'",
  "font-src 'self'",
  "object-src 'none'",
  "base-uri 'none'",
  "form-action 'none'",
  "frame-ancestors 'none'",
].join('; ');

const DEVELOPMENT_CSP = [
  "default-src 'self'",
  "script-src 'self' 'unsafe-inline'",
  "style-src 'self' 'unsafe-inline'",
  "img-src 'self' data: http://127.0.0.1:* http://localhost:*",
  "media-src http://127.0.0.1:* http://localhost:*",
  "connect-src 'self' ws://localhost:* http://localhost:*",
  "font-src 'self' data:",
  "object-src 'none'",
  "base-uri 'none'",
  "form-action 'none'",
  "frame-ancestors 'none'",
].join('; ');

function cspPlugin(): Plugin {
  return {
    name: 'berrydisco-csp',
    transformIndexHtml(html, context) {
      const csp = context.server ? DEVELOPMENT_CSP : PRODUCTION_CSP;
      return html.replace(
        '<!--BERRYDISCO_CSP-->',
        `<meta http-equiv="Content-Security-Policy" content="${csp}">`,
      );
    },
  };
}

export default defineConfig({
  main: {
    resolve: {
      alias: { '@berrydisco/contracts': contracts },
    },
    build: { externalizeDeps: { exclude: ['@berrydisco/contracts', '@berrydisco/design-tokens', 'zod'] } },
  },
  preload: {
    resolve: {
      alias: { '@berrydisco/contracts': contracts },
    },
    build: { externalizeDeps: { exclude: ['@berrydisco/contracts', '@berrydisco/design-tokens', 'zod'] } },
  },
  renderer: {
    resolve: {
      alias: { '@berrydisco/contracts': contracts },
    },
    plugins: [react(), cspPlugin()],
  },
});
