import { join } from 'node:path';
import { expect, test, type ElectronApplication, type Page } from '@playwright/test';
import { launchApp, signIn, uploadDrawer, waitForTracks } from '../support/app';
import { FIXTURES } from '../support/env';
import { apiRequest, importFile, login, readStack, waitForImport } from '../support/stack';

/**
 * Visual snapshots at the two window sizes `docs/qa/TESTING.md` §7.3 names, 1280 × 800 (the
 * window `main/index.ts` opens with) and 1440 × 900.
 *
 * **Not part of `pnpm test:e2e:desktop`.** The renderer ships no font files (`font-src 'self'` in
 * `shared/csp.ts`, no `@font-face` in the bundle), so its text is drawn with whatever fontconfig
 * substitutes for `Bricolage Grotesque` / `Inter` / `system-ui` on the machine that runs the test.
 * Antialiasing and hinting then differ between hosts, and a committed baseline is only valid for
 * the host that produced it. The suite therefore runs this file on demand
 * (`pnpm test:e2e:visual`, which packages the app first), and the baselines under
 * `e2e/specs/__screenshots__/visual.spec.ts/` — the `snapshotPathTemplate` in
 * `e2e/playwright.config.ts` — are Linux renders from 2026-12-10, proven stable by two consecutive
 * runs on that host. Regenerate with
 * `pnpm test:e2e:visual --update-snapshots` on the host you intend to gate.
 *
 * The library is reset to a fixed three-file state first, because the other journeys upload,
 * rename and delete tracks in the same database: a snapshot of "whatever the earlier specs left"
 * is stable only for one file order. Titles, artists, durations and the sidebar counts are then
 * identical on every run.
 */
const FIXTURES_FOR_SNAPSHOT = ['01-test-track.flac', '02-mp3-track.mp3', '05-second-track.flac'];

const SIZES = [
  { width: 1280, height: 800 },
  { width: 1440, height: 900 },
] as const;

async function resize(
  app: ElectronApplication,
  page: Page,
  size: { width: number; height: number },
): Promise<void> {
  await app.evaluate(({ BrowserWindow }, target) => {
    const window = BrowserWindow.getAllWindows()[0];
    if (!window) throw new Error('the packaged app has no window');
    window.setContentSize(target.width, target.height);
  }, size);
  // The layout is what is being snapshotted, so wait for the renderer to agree with the window
  // rather than for a duration.
  await expect
    .poll(() => page.evaluate(() => [window.innerWidth, window.innerHeight]))
    .toEqual([size.width, size.height]);
}

test('visual: library and upload drawer at 1280x800 and 1440x900', async () => {
  const state = readStack();
  const launched = await launchApp({ window: 'visible' });
  try {
    const { app, page } = launched;
    await signIn(page, state);
    await waitForTracks(page);

    // A8 guard: the bundled Inter face must be loaded before any baseline is compared, or a
    // host-fontconfig substitution would silently produce a host-bound render.
    await expect
      .poll(() => page.evaluate(() => document.fonts.check('16px "Inter"')))
      .toBe(true);

    // Deterministic catalogue: drop everything the earlier journeys created, then import the
    // three fixtures in name order and wait for each job, so the table is the same on every run.
    const token = (await login(state)).accessToken;
    const listed = await apiRequest<{ items: Array<{ id: string }> }>(state, '/tracks?limit=200', {
      token,
    });
    expect(listed.status).toBe(200);
    for (const track of listed.body.items) {
      // `deleteTrack` answers 204 (docs/api/openapi.yaml); the audio file goes with it.
      const removed = await apiRequest(state, `/tracks/${track.id}`, { method: 'DELETE', token });
      expect(removed.status).toBe(204);
    }
    for (const name of FIXTURES_FOR_SNAPSHOT) {
      const job = await importFile(state, token, join(FIXTURES, name));
      const finished = await waitForImport(state, token, job.importId);
      expect(finished.status).toBe('succeeded');
    }

    await page.reload();
    await waitForTracks(page);
    const table = page.getByRole('table', { name: 'All tracks' });
    await expect(table.locator('tbody tr')).toHaveCount(FIXTURES_FOR_SNAPSHOT.length);

    for (const size of SIZES) {
      await resize(app, page, size);
      await expect(page).toHaveScreenshot(`library-${size.width}x${size.height}.png`);
    }

    // The drawer is the other surface with a transition (`drawer-in`); animations are disabled by
    // the `toHaveScreenshot` defaults in `playwright.config.ts`, so the frame is the settled one.
    await page.getByRole('button', { name: /^Upload/ }).first().click();
    const drawer = uploadDrawer(page);
    // Two "Choose files" buttons exist once the drawer is empty (footer and empty state); the
    // first is the footer's, which is present in both states.
    await expect(drawer.getByRole('button', { name: 'Choose files' }).first()).toBeVisible();
    for (const size of SIZES) {
      await resize(app, page, size);
      await expect(page).toHaveScreenshot(`upload-drawer-${size.width}x${size.height}.png`);
    }
  } finally {
    await launched.close();
  }
});
