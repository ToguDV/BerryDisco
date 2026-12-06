import { defineConfig } from '@playwright/test';

/**
 * The design gate: the React Native app rendered through react-native-web at the Android
 * viewport (390 × 844, 2× density), one Chromium page at a time and no emulator.
 *
 * `pnpm test:e2e:design` exports the web build first; this config only serves it.
 */
export default defineConfig({
  testDir: '.',
  testMatch: ['**/*.spec.ts'],
  timeout: 90_000,
  expect: { timeout: 15_000 },
  fullyParallel: false,
  workers: 1,
  reporter: [['list']],
  outputDir: 'test-results',
  use: {
    baseURL: 'http://127.0.0.1:4173',
    viewport: { width: 390, height: 844 },
    deviceScaleFactor: 2,
    isMobile: true,
    hasTouch: true,
    colorScheme: 'dark',
    locale: 'en-GB',
    timezoneId: 'UTC',
    trace: 'off',
  },
  webServer: {
    // Playwright resolves `command` relative to this config file, so the app root is explicit.
    cwd: '..',
    command: 'node scripts/serve-web.mjs',
    url: 'http://127.0.0.1:4173',
    reuseExistingServer: true,
    timeout: 30_000,
  },
});
