import { _electron as electron, expect, type ElectronApplication, type Page } from '@playwright/test';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { ADMIN_EMAIL, ADMIN_PASSWORD, PACKAGED_BINARY } from './env';
import { electronLaunchArgs, packagedLaunchEnv } from './packaging.js';
import type { StackState } from './stack';

/**
 * Launches the unpacked binary produced by `electron-builder --dir` (docs/qa/TESTING.md §7.3),
 * never a dev server and never the electron-vite output via the workspace `electron` module.
 *
 * Each launch gets a throwaway profile: `BERRYDISCO_USER_DATA_DIR` is the test seam in
 * `apps/desktop/src/main/index.ts` that redirects `app.getPath('userData')`, so a token,
 * a remembered server URL or a resumable upload from a previous run cannot leak in.
 */
export interface LaunchedApp {
  app: ElectronApplication;
  page: Page;
  userDataDir: string;
  close: () => Promise<void>;
}

export async function launchApp(
  options: { window?: 'hidden' | 'visible' } = {},
): Promise<LaunchedApp> {
  const userDataDir = await mkdtemp(join(tmpdir(), 'berrydisco-e2e-profile-'));
  // `hidden` is the default (ADR-0020). The visual snapshot suite asks for `visible`: an
  // unmapped window never produces a composited frame, and `page.screenshot()` waits 20 s for
  // one and then fails, so a pixel baseline needs a window the display server actually paints.
  const windowMode = (options.window ?? process.env.BERRYDISCO_E2E_WINDOW ?? 'hidden') as 'hidden' | 'visible';
  const app = await electron.launch({
    executablePath: PACKAGED_BINARY,
    // The seam set (throwaway profile, hidden window unless `visible` was asked for,
    // update feed off) is defined once in `./packaging.js`, shared with the packaging
    // smoke script; `hidden` is the default (ADR-0020). Set
    // `BERRYDISCO_E2E_WINDOW=visible` in the shell to watch a journey while debugging.
    env: packagedLaunchEnv(userDataDir, windowMode, process.env),
    // GitHub's runner cannot install Chromium's setuid sandbox helper, so CI opts out of the
    // sandbox explicitly. Unset locally: the packaged binary launches sandboxed here.
    args: electronLaunchArgs(process.env),
    timeout: 60_000,
  });
  const page = await app.firstWindow();
  await page.waitForLoadState('domcontentloaded');
  // ADR-0020: when the suite asked for the hidden seam, prove it reached the app. The failure this
  // guards is a window becoming visible on the machine running the suite, which is what the seam
  // exists to prevent; `BERRYDISCO_E2E_WINDOW=visible` keeps the escape hatch honest.
  if (windowMode !== 'visible') {
    const shown = await app.evaluate(({ BrowserWindow }) =>
      BrowserWindow.getAllWindows().filter((candidate) => candidate.isVisible()).length,
    );
    if (shown > 0) {
      throw new Error('the E2E window is visible: BERRYDISCO_E2E_WINDOW=hidden was not honoured');
    }
  }
  page.setDefaultTimeout(20_000);
  // The switch mutes the sink and cannot be read back per window; `setAudioMuted` is the
  // per-webContents flag, and asserting it is what stops a future refactor from putting sound
  // back in the room (AGENTS.md section 8).
  await app.evaluate(({ BrowserWindow }) => {
    for (const candidate of BrowserWindow.getAllWindows()) {
      candidate.webContents.setAudioMuted(true);
    }
  });
  const audible = await app.evaluate(({ BrowserWindow }) =>
    BrowserWindow.getAllWindows().filter((candidate) => !candidate.webContents.isAudioMuted())
      .length,
  );
  if (audible > 0) {
    throw new Error('the E2E app is not muted: --mute-audio was not honoured');
  }
  return {
    app,
    page,
    userDataDir,
    close: async () => {
      await app.close().catch(() => undefined);
      await rm(userDataDir, { recursive: true, force: true }).catch(() => undefined);
    },
  };
}

/**
 * Connect screen -> reachability check -> credentials step.
 *
 * The blur handler on the server field runs the reachability check and disables the Connect
 * button while it runs, so the suite blurs deliberately and waits for the check to settle
 * before clicking, rather than relying on a click that also triggers the blur.
 */
export async function connectToServer(page: Page, serverUrl: string): Promise<void> {
  const server = page.getByLabel('Server');
  await server.fill(serverUrl);
  await server.press('Tab');
  await expect(page.getByText(/Reachable/)).toBeVisible();
  await page.getByRole('button', { name: 'Connect' }).click();
  await expect(page.getByRole('heading', { name: 'Sign in' })).toBeVisible();
}

/** Connect screen -> connect -> credentials -> library. */
export async function signIn(page: Page, state: StackState): Promise<void> {
  await page.getByRole('heading', { name: 'Connect' }).waitFor();
  await connectToServer(page, state.baseUrl);
  await submitCredentials(page, ADMIN_EMAIL, ADMIN_PASSWORD);
  // Afterglow lands on Home at `/`; every journey that needs the library table navigates
  // through `waitForTracks`, while the home journey keeps the landing itself as its subject.
  await page.getByRole('heading', { name: /Welcome back/ }).waitFor();
}

export async function submitCredentials(
  page: Page,
  email: string,
  password: string,
): Promise<void> {
  await page.getByLabel('Email').fill(email);
  await page.getByLabel('Password').fill(password);
  await page.getByRole('button', { name: 'Sign in' }).click();
}

/**
 * Every key and value in `localStorage` and `sessionStorage`. The renderer must never hold a
 * token: access and refresh tokens live in the main process (HANDOFF §7, SECURITY §5).
 */
export async function rendererStorage(page: Page): Promise<string[]> {
  return page.evaluate(() => {
    const entries: string[] = [];
    for (const store of [window.localStorage, window.sessionStorage]) {
      for (let index = 0; index < store.length; index += 1) {
        const key = store.key(index);
        if (key === null) continue;
        entries.push(`${key}=${store.getItem(key) ?? ''}`);
      }
    }
    return entries;
  });
}

/** Waits until the library route shows the track table with at least one row. */
export async function waitForTracks(page: Page): Promise<void> {
  const table = page.getByRole('table', { name: 'All tracks' });
  if (!(await table.isVisible().catch(() => false))) {
    const tracksLink = page
      .getByRole('navigation', { name: 'Browse' })
      .getByRole('link', { name: 'Tracks' });
    if (await tracksLink.isVisible().catch(() => false)) await tracksLink.click();
  }
  await table.waitFor();
  await table.locator('tbody tr').first().waitFor();
}

/** The upload drawer, plus a helper that adds paths through the same IPC drag-and-drop uses. */
export function uploadDrawer(page: Page) {
  return page.locator('section[aria-label="Uploads"]');
}

export async function addUploads(page: Page, paths: string[]): Promise<void> {
  await page.evaluate(async (list: string[]) => {
    await window.berry.uploads.add({ paths: list });
  }, paths);
}

export interface OwnedUploadRow {
  id: string;
  filename: string;
  status: string;
  errorCode: string | null;
  trackId: string | null;
  existingTrackId: string | null;
  progress: number;
  receivedBytes: number;
  sizeBytes: number;
}

export async function uploadRows(page: Page): Promise<OwnedUploadRow[]> {
  return page.evaluate(async () => {
    const rows = await window.berry.uploads.list();
    return rows.map((row) => ({
      id: row.id,
      filename: row.filename,
      status: row.status,
      errorCode: row.errorCode,
      trackId: row.trackId,
      existingTrackId: row.existingTrackId,
      progress: row.progress,
      receivedBytes: row.receivedBytes,
      sizeBytes: row.sizeBytes,
    }));
  });
}

export interface MediaSnapshot {
  events: string[];
  currentTime: number;
  paused: boolean;
  duration: number;
  currentSrc: string;
}

/**
 * Installs a recorder on the player's <audio> element. Playwright cannot observe media
 * element events otherwise, and `currentTime` alone does not prove the decoder reached
 * `canplay`. Call once after the shell mounts, before pressing play.
 */
export async function recordMedia(page: Page): Promise<void> {
  await page.evaluate(() => {
    const audio = document.querySelector('audio');
    if (!audio) throw new Error('the player audio element is missing');
    const bucket: string[] = [];
    (window as unknown as { __mediaEvents: string[] }).__mediaEvents = bucket;
    for (const name of [
      'canplay',
      'canplaythrough',
      'loadedmetadata',
      'playing',
      'waiting',
      'seeking',
      'seeked',
      'pause',
      'ended',
      'error',
    ]) {
      audio.addEventListener(name, () => bucket.push(name));
    }
  });
}

export async function mediaSnapshot(page: Page): Promise<MediaSnapshot> {
  return page.evaluate(() => {
    const audio = document.querySelector('audio');
    if (!audio) throw new Error('the player audio element is missing');
    return {
      events: (window as unknown as { __mediaEvents?: string[] }).__mediaEvents ?? [],
      currentTime: audio.currentTime,
      paused: audio.paused,
      duration: Number.isFinite(audio.duration) ? audio.duration : 0,
      currentSrc: audio.currentSrc,
    };
  });
}
