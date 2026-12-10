import { defineConfig } from '@playwright/test';

/**
 * Desktop E2E: the ten journey spec files in docs/qa/TESTING.md §7.3 (seventeen tests),
 * run against the packaged
 * Electron binary and a real API + worker (global setup owns the stack).
 *
 * Retries follow TESTING.md §11: max 2 in CI, 0 locally. `workers: 1` because every
 * scenario shares one library database and one API port; Playwright's parallel workers
 * would race on both.
 *
 * Run with `pnpm test:e2e:desktop` from the repository root, which builds and packages
 * `apps/desktop/release/linux-unpacked/berrydisco` first. On a host without a display,
 * wrap it in `xvfb-run -a`.
 *
 * Two projects, because the two suites answer different questions and only one of them can be
 * stable wherever the app is launched:
 *
 * * `journeys` — the seventeen scripted tests, run by `pnpm test:e2e:desktop`.
 * * `visual` — `specs/visual.spec.ts`, the 1280/1440 pixel baselines. Opt-in
 *   (`pnpm test:e2e:visual`): the renderer ships no font files, so its text is drawn by the
 *   host's fontconfig substitution and a committed baseline is only valid on the image that
 *   produced it (`docs/qa/TESTING.md` §7.3).
 */
export default defineConfig({
  testDir: './specs',
  testMatch: '**/*.spec.ts',
  timeout: 180_000,
  expect: {
    timeout: 20_000,
    toHaveScreenshot: {
      // A finite transition (`drawer-in`, the hover states) is cancelled and the frame is
      // captured in its settled position instead of whichever intermediate frame arrived first.
      animations: 'disabled',
      caret: 'hide',
      // Not pixel-exact: a regression detector. Glyph rasterisation differs between otherwise
      // identical Linux hosts and 0.2 % of a 1440×900 frame is still far below the area any
      // layout or spacing change moves.
      threshold: 0.2,
      maxDiffPixelRatio: 0.002,
    },
  },
  snapshotPathTemplate: '{testDir}/__screenshots__/{testFileName}/{arg}{ext}',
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
  projects: [
    { name: 'journeys', testIgnore: '**/visual.spec.ts' },
    { name: 'visual', testMatch: '**/visual.spec.ts' },
  ],
  globalSetup: './global-setup.ts',
  globalTeardown: './global-teardown.ts',
});
