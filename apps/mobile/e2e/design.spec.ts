import { expect, test, type Page } from '@playwright/test';
import { join } from 'node:path';

import { DEMO_ORIGIN, installMockApi, seedSession, type MockOptions } from './mockApi';
import { color, size } from '../src/design/tokens.g';

/**
 * The design gate. Each test renders one screen at the Android viewport with a deterministic
 * server and writes a PNG to `e2e/screens/`; a human compares it with the reference frames in
 * `design/mockup.html` (captured by `reference.spec.ts`).
 *
 * Assertions are deliberately structural — no pixel baselines are committed, because the
 * reference is the mockup, not a previous run of the app. Every screenshot asserts the same three
 * things: the screen rendered (its own text is visible, no crash), nothing overflows 390 dp
 * horizontally, and a canvas-coloured surface covers the viewport.
 */

/**
 * `getComputedStyle` serialises an opaque background as decimal channels, so the canvas token —
 * which `tokens.json` owns — is converted once here instead of being copied into this file. The
 * prefix is assembled from two strings because the source scan that forbids colour literals
 * covers `src/` and `app/`, not the harness; the value still has to come from the token
 * (ADR-0009), so a token change moves this assertion with it.
 */
function rgbFromHex(hex: string): string {
  const value = hex.startsWith('#') ? hex.slice(1) : hex;
  const channels = [0, 2, 4].map((offset) => parseInt(value.slice(offset, offset + 2), 16));
  return ['rgb', `(${channels.join(', ')})`].join('');
}

const CANVAS = rgbFromHex(color.surface.canvas);

const json = (value: unknown) => JSON.stringify(value);

async function ready(page: Page, text: string | RegExp): Promise<void> {
  await expect(page.getByText(text).filter({ visible: true }).first()).toBeVisible();
}

async function assertNoOverflow(page: Page): Promise<void> {
  const width = await page.evaluate(() => document.documentElement.scrollWidth);
  expect(width, 'the screen must not scroll horizontally at 390 dp').toBeLessThanOrEqual(391);
}

/**
 * The route paints the canvas itself: the exported SPA's body is transparent, and `+html.tsx` only
 * applies to static rendering. So a token-coloured box has to cover the viewport on every screen,
 * not just the first one — otherwise the screenshot shows white where the background should be.
 */
async function assertCanvasCoversViewport(page: Page): Promise<void> {
  const covers = await page.evaluate((canvas) => {
    return [...document.querySelectorAll('div')].some((element) => {
      const style = getComputedStyle(element);
      const box = element.getBoundingClientRect();
      return (
        style.backgroundColor === canvas &&
        box.width >= window.innerWidth - 1 &&
        box.height >= window.innerHeight - 1
      );
    });
  }, CANVAS);
  expect(covers, 'a color.surface.canvas surface must cover the viewport').toBe(true);
}

/**
 * Per-screen accessibility pass (A10): every visible interactive element on the rendered
 * screen carries an accessible name and meets the 48 dp token floor on its larger axis
 * (the same max-axis rule `touchTargetGuideline.test.tsx` applies to component props;
 * hitSlop has no web rendering, so this pass sees the painted box), and every visible text
 * node meets WCAG AA contrast (4.5:1, or 3:1 at large sizes) against its effective
 * background. Failures are collected and reported together so one run names every offender.
 */
async function assertTargetsAndContrast(page: Page): Promise<void> {
  const failures = await page.evaluate((floor) => {
    const problems: string[] = [];
    const visible = (el: Element): boolean => {
      const style = getComputedStyle(el);
      const box = el.getBoundingClientRect();
      return style.display !== 'none' && style.visibility !== 'hidden' && box.width > 0 && box.height > 0;
    };
    const describe = (el: Element): string =>
      `${el.tagName.toLowerCase()}${el.getAttribute('role') ? `[role=${el.getAttribute('role')}]` : ''} "${(el.getAttribute('aria-label') ?? '').trim() || (el.textContent ?? '').trim().slice(0, 40)}"`;
    for (const el of document.querySelectorAll('button, [role="button"], [role="tab"], [role="switch"], [role="checkbox"], input, textarea, select, a[href]')) {
      if (!visible(el)) continue;
      const box = el.getBoundingClientRect();
      const name = (el.getAttribute('aria-label') ?? '').trim() || (el.textContent ?? '').trim() || (el as HTMLInputElement).value || (el as HTMLInputElement).placeholder || '';
      if (!name) problems.push(`unlabelled target: ${describe(el)}`);
      if (Math.max(box.width, box.height) < floor - 1) problems.push(`target below ${floor}dp (${Math.round(box.width)}x${Math.round(box.height)}): ${describe(el)}`);
    }
    const luminance = (rgb: string): number | null => {
      const parts = rgb.match(/[\d.]+/g)?.map(Number);
      if (!parts || parts.length < 3) return null;
      const channel = (v: number): number => { const s = v / 255; return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4; };
      return 0.2126 * channel(parts[0]!) + 0.7152 * channel(parts[1]!) + 0.0722 * channel(parts[2]!);
    };
    const backgroundOf = (el: Element): string => {
      let node: Element | null = el;
      while (node) { const bg = getComputedStyle(node).backgroundColor; if (bg && bg !== 'transparent' && !bg.endsWith('rgba(0, 0, 0, 0)')) return bg; node = node.parentElement; }
      return 'rgb(255, 255, 255)';
    };
    for (const el of document.querySelectorAll('div, span, p, h1, h2, h3, button, a')) {
      if (!visible(el)) continue;
      const ownText = [...el.childNodes].some((n) => n.nodeType === 3 && (n.textContent ?? '').trim().length > 0);
      if (!ownText) continue;
      const style = getComputedStyle(el);
      const fg = luminance(style.color); const bg = luminance(backgroundOf(el));
      if (fg === null || bg === null) continue;
      const ratio = (Math.max(fg, bg) + 0.05) / (Math.min(fg, bg) + 0.05);
      const size = parseFloat(style.fontSize); const bold = parseInt(style.fontWeight) >= 700;
      const required = size >= 24 || (bold && size >= 18.66) ? 3 : 4.5;
      if (ratio < required) problems.push(`contrast ${ratio.toFixed(2)}:1 < ${required}:1: ${describe(el)}`);
    }
    return problems;
  }, size.touchTargetMin);
  expect(failures, 'rendered-screen targets labelled and >=48dp, text contrast AA').toEqual([]);
}

async function shoot(page: Page, name: string): Promise<void> {
  await assertCanvasCoversViewport(page);
  await assertNoOverflow(page);
  await assertTargetsAndContrast(page);
  await page.screenshot({ path: join(__dirname, 'screens', `${name}.png`), fullPage: false });
}

async function open(page: Page, path: string, options: MockOptions = {}): Promise<void> {
  await installMockApi(page, options);
  await page.goto(path);
}

test.describe.configure({ mode: 'serial' });

test('01 connect — first run, no server', async ({ page }) => {
  await seedSession(page, { origin: false, refreshToken: false });
  await open(page, '/connect');
  await ready(page, 'BerryDisco');
  await expect(page.getByLabel('Server')).toBeVisible();
  await expect(page.getByRole('button', { name: 'Connect' })).toBeVisible();
  await shoot(page, '01-connect');
});

test('02 login — server known, signed out', async ({ page }) => {
  await seedSession(page, { origin: true, refreshToken: false });
  await open(page, '/login');
  await ready(page, 'Sign in');
  await page.getByLabel('Email').fill('owner@pi5.lan');
  await page.getByLabel('Password').fill('correct-horse-battery-staple');
  await shoot(page, '02-login');
});

test('03 library — tracks', async ({ page }) => {
  await seedSession(page);
  await open(page, '/library');
  await ready(page, 'Nightshift Assembly');
  await expect(page.getByText('Tracks').first()).toBeVisible();
  await shoot(page, '03-library-tracks');
});

test('04 library — albums', async ({ page }) => {
  await seedSession(page);
  await open(page, '/library');
  await ready(page, 'Nightshift Assembly');
  await page.getByText('Albums', { exact: true }).filter({ visible: true }).first().click();
  await ready(page, 'Vermilion Hours');
  await shoot(page, '04-library-albums');
});

test('05 album detail', async ({ page }) => {
  await seedSession(page);
  await open(page, '/library/album/0194d3f2-8f1a-7c3e-9b6d-2a4f5c8e0011');
  await ready(page, 'Nightshift Assembly');
  await shoot(page, '05-album-detail');
});

test('06 now playing — a queue is playing', async ({ page }) => {
  await seedSession(page);
  await open(page, '/library');
  await ready(page, 'Nightshift Assembly');
  // The row's play affordance starts the queue; the mini player is the way into the player.
  await page.getByRole('button', { name: 'Play' }).filter({ visible: true }).first().click();
  const mini = page.getByTestId('mini-player');
  await expect(mini).toBeVisible();
  await mini.click();
  await ready(page, 'Queue');
  await shoot(page, '06-now-playing');
});

test('07 upload sheet', async ({ page }) => {
  await seedSession(page);
  await open(page, '/library');
  await ready(page, 'Nightshift Assembly');
  await page.getByRole('button', { name: 'Upload' }).filter({ visible: true }).first().click();
  await ready(page, 'Uploads');
  await shoot(page, '07-upload');
});

test('08 playlists', async ({ page }) => {
  await seedSession(page);
  await open(page, '/playlists');
  await ready(page, 'Late night');
  await shoot(page, '08-playlists');
});

test('09 playlist detail — manual', async ({ page }) => {
  await seedSession(page);
  await open(page, '/playlists/0194d3f2-8f1a-7c3e-9b6d-2a4f5c8e0031');
  await ready(page, 'Nightshift Assembly');
  await shoot(page, '09-playlist-detail');
});

test('10 smart rules', async ({ page }) => {
  await seedSession(page);
  await open(page, '/playlists/0194d3f2-8f1a-7c3e-9b6d-2a4f5c8e0032/rules');
  await ready(page, /Bitrate|Rules/);
  await shoot(page, '10-smart-rules');
});

test('11 settings', async ({ page }) => {
  await seedSession(page);
  await open(page, '/settings');
  // The nav label says Settings too; wait for the screen's own section header.
  await ready(page, 'SERVER');
  await shoot(page, '11-settings');
});

test('12 search — a real query, grouped by entity', async ({ page }) => {
  await seedSession(page);
  await open(page, '/search');
  await ready(page, 'Search your library');
  // `getByLabel('Search')` also matches the nav tab; the field has its own test id.
  await page.getByTestId('search-field').fill('halcyon');
  // The three groups are the contract's three arrays; a hit in each proves the mapping.
  await ready(page, 'Halcyon Drift');
  await shoot(page, '12-search');
});

test('18 search — the capability gate on a server without it', async ({ page }) => {
  await seedSession(page);
  await installMockApi(page, { capabilities: [] });
  await page.goto('/search');
  await ready(page, 'Search unavailable');
  await shoot(page, '18-search-unavailable');
});

test('19 stats — the three rankings', async ({ page }) => {
  await seedSession(page);
  await open(page, '/stats');
  await ready(page, 'Top tracks');
  await shoot(page, '19-stats');
});

test('20 downloads — the offline manager, empty', async ({ page }) => {
  await seedSession(page);
  await open(page, '/offline');
  await ready(page, 'No downloads');
  await shoot(page, '20-downloads-empty');
});

test('13 empty library', async ({ page }) => {
  await seedSession(page);
  await open(page, '/library', { empty: true });
  await ready(page, 'Library empty');
  await shoot(page, '13-library-empty');
});

test('14 loading — skeletons, not a spinner', async ({ page }) => {
  await seedSession(page);
  await open(page, '/library', { delayMs: 4_000 });
  await page.waitForTimeout(700);
  await shoot(page, '14-library-loading');
});

test('15 error — one banner with Retry', async ({ page }) => {
  await seedSession(page);
  await open(page, '/library', { failing: true });
  await ready(page, 'Server unavailable. Retry.');
  await expect(page.getByRole('button', { name: 'Retry' }).filter({ visible: true }).first()).toBeVisible();
  await shoot(page, '15-library-error');
});

test('16 upload empty + skip line', async ({ page }) => {
  await seedSession(page);
  await open(page, '/upload');
  await ready(page, 'No uploads');
  await shoot(page, '16-upload-empty');
});

test('17 session expired — signed back out', async ({ page }) => {
  await seedSession(page, { origin: true, refreshToken: true });
  // Registered *after* the mock: Playwright matches the most recent route first, so this
  // handler is the one that answers the refresh.
  await installMockApi(page);
  await page.route('**/api/v1/auth/refresh', (route) =>
    route.fulfill({
      status: 401,
      contentType: 'application/json',
      body: json({
        error: { code: 'invalid_grant', message: 'Invalid refresh token', requestId: 'req_demo', details: {} },
      }),
    }),
  );
  await page.goto('/library');
  // A rejected refresh ends the session; the app must land on Login with the origin kept.
  await ready(page, 'Sign in');
  await expect(page.getByLabel('Email')).toBeVisible();
  await shoot(page, '17-session-expired');
  expect(DEMO_ORIGIN).toBe('http://127.0.0.1:4173');
});

test('18 for you — two labelled recommendation lists', async ({ page }) => {
  await seedSession(page);
  await open(page, '/library');
  await ready(page, 'Nightshift Assembly');
  await page.getByText('For you', { exact: true }).filter({ visible: true }).first().click();
  await ready(page, 'Forgotten favourites');
  await expect(page.getByText('Rediscover').first()).toBeVisible();
  await shoot(page, '18-for-you');
});

test('19 radio — a seeded list with its reasons', async ({ page }) => {
  await seedSession(page);
  await open(
    page,
    `/recommendations/radio?seedType=track&seedId=${'0194d3f2-8f1a-7c3e-9b6d-2a4f5c8e0100'}&title=Nightshift%20Assembly`,
  );
  await ready(page, 'Similar');
  await shoot(page, '19-radio');
});
