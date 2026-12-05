/// <reference types="vite/client" />

import type { DesktopApi } from '@berrydisco/contracts';

declare global {
  interface Window {
    berry: DesktopApi;
  }
}

declare module '*.css';

export {};
