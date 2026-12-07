/// <reference types="vite/client" />

import type { DesktopApi } from '@berrydisco/contracts';

declare global {
  /**
   * The three dev-only defaults `scripts/dev-stack.sh` exports for `pnpm dev:desktop`
   * (`lib/dev-credentials.ts` explains when they are used and why they never reach a package).
   * Vite only exposes `VITE_`-prefixed variables to the renderer.
   */
  interface ImportMetaEnv {
    readonly VITE_BERRYDISCO_DEV_SERVER?: string;
    readonly VITE_BERRYDISCO_DEV_EMAIL?: string;
    readonly VITE_BERRYDISCO_DEV_PASSWORD?: string;
  }

  interface ImportMeta {
    readonly env: ImportMetaEnv;
  }

  interface Window {
    berry: DesktopApi;
  }
}

declare module '*.css';

export {};
