import { defineConfig } from '@playwright/test';

/**
 * Desktop E2E: the seven scenarios in docs/qa/TESTING.md §7.3, run against the packaged
 * Electron binary and a real API + worker (global setup owns the stack).
 *
 * Retries follow TESTING.md §11: max 2 in CI, 0 locally. `workers: 1` because every
 * scenario shares one library database and one API port; Playwright's parallel workers
 * would race on both.
 *
 * Run with `pnpm test:e2e:desktop` from the repository root, which builds and packages
 * `apps/desktop/release/linux-unpacked/berrydisco` first. On a host without a display,
 * wrap it in `xvfb-run -a`.
 */
export default defineConfig({
  testDir: './specs',
  testMatch: '**/*.spec.ts',
  timeout: 180_000,
  expect: { timeout: 20_000 },
  fullyParallel: false,
  workers: 1,
  retries: process.env.CI ? 2 : 0,
  forbidOnly: Boolean(process.env.CI),
  reporter: [
    ['list'],
    ['html', { outputFolder: 'playwright-report', open: 'never' }],
  ],
  use: {
    trace: 'retain-on-failure',
    screenshot: 'only-on-failure',
    video: 'off',
  },
  globalSetup: './global-setup.ts',
  globalTeardown: './global-teardown.ts',
});
