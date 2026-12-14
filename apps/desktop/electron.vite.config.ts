import { resolve } from 'node:path';
import { defineConfig } from 'electron-vite';
import type { Plugin } from 'vite';
import react from '@vitejs/plugin-react';
import { DEVELOPMENT_CSP, PRODUCTION_CSP } from './src/shared/csp';

const contracts = resolve(__dirname, '../../packages/contracts/src/index.ts');
const redact = resolve(__dirname, '../../packages/redact/src/index.ts');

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
      alias: { '@berrydisco/contracts': contracts, '@berrydisco/redact': redact },
    },
    build: { externalizeDeps: { exclude: ['@berrydisco/contracts', '@berrydisco/design-tokens', '@berrydisco/redact', 'zod'] } },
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
