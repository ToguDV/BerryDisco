import { expect, test } from '@playwright/test';
import { openExternalChannel } from '../../src/shared/external-links';
import { launchApp } from '../support/app';
import { expectAccessible } from '../support/axe';

/**
 * The controls `docs/SECURITY.md` §4.1 attributes to the process boundary, asserted on the
 * packaged binary rather than on a dev server, because that is where the custom scheme, the
 * shipped CSP and the navigation guards actually live.
 */
test.describe('Electron hardening', () => {
  test('serves the renderer from app://berrydisco under the shipped CSP', async () => {
    const { page, close } = await launchApp();
    try {
      const url = new URL(page.url());
      expect(url.protocol).toBe('app:');
      expect(url.host).toBe('berrydisco');
      expect(url.pathname).toBe('/index.html');

      const meta = await page.evaluate(
        () =>
          document
            .querySelector('meta[http-equiv="Content-Security-Policy"]')
            ?.getAttribute('content') ?? '',
      );
      const header = await page.evaluate(async () => {
        const response = await fetch(location.href);
        return response.headers.get('content-security-policy') ?? '';
      });
      // One policy, injected as a meta tag at build time and repeated as a response header.
      expect(header).toBe(meta);
      // E6: no inline or evaluated script, style only from the bundle, media only from the
      // loopback proxy that keeps the access token out of the player.
      expect(header).not.toContain("'unsafe-inline'");
      expect(header).not.toContain("'unsafe-eval'");
      expect(header).toContain("script-src 'self'");
      expect(header).toContain("style-src 'self'");
      expect(header).toContain('media-src http://127.0.0.1:*');
      expect(header).toContain('connect-src \'self\'');
      expect(header).toContain("object-src 'none'");

      // The accessibility gate runs under this policy: `@axe-core/playwright` injects axe through
      // `page.evaluate`, not through a `<script>` element, so `script-src 'self'` does not block it
      // (support/axe.ts). If that ever changes, this assertion fails before the other journeys do.
      await page.getByRole('heading', { name: 'Connect' }).waitFor();
      await expectAccessible(page, 'connect under the shipped CSP');
    } finally {
      await close();
    }
  });

  test('refuses to navigate the window away from the app document', async () => {
    const { app, page, close } = await launchApp();
    try {
      await expect(page.getByRole('heading', { name: 'Connect' })).toBeVisible();
      const before = page.url();

      // E1: no window is ever created from the renderer.
      expect(await page.evaluate(() => window.open('https://example.com/') === null)).toBe(true);
      expect(await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().length)).toBe(
        1,
      );

      // E2: a script-initiated navigation is cancelled, not followed.
      await page.evaluate(() => {
        window.location.href = 'https://example.com/';
      });
      await page.waitForTimeout(1_000);
      expect(page.url()).toBe(before);
      // Asserted through `evaluate`, not a locator: Playwright keeps waiting for a navigation
      // that was cancelled and never commits, so an actionability check would time out on a
      // page that is in fact still rendered and interactive.
      const text = await page.evaluate(() => document.body.innerText);
      expect(text).toContain('Connect');
      await expectAccessible(page, 'connect after refused navigation');
      expect(
        await page.evaluate(async () => (await window.berry.session.get()).signedIn),
      ).toBe(false);
    } finally {
      await close();
    }
  });

  test('opens no external URL that is not the configured server', async () => {
    const { app, page, close } = await launchApp();
    try {
      // `shell.openExternal` is replaced for the length of the test, so the assertion is about
      // the call, not about whether a browser happened to start on this host.
      await app.evaluate(({ shell }) => {
        const target = globalThis as unknown as { opened: string[]; attempts: string[] };
        target.opened = [];
        target.attempts = [];
        shell.openExternal = async (url: string) => {
          target.opened.push(url);
        };
      });

      await page.evaluate(() => {
        const anchor = document.createElement('a');
        anchor.id = 'external-probe';
        anchor.href = 'https://example.com/';
        anchor.textContent = 'external';
        document.body.appendChild(anchor);
      });

      // A real click reaches the preload interceptor, which asks main; main refuses because the
      // only allow-listed origin is the configured server, and none is configured here.
      await page.click('#external-probe');
      await page.waitForTimeout(600);
      expect(
        await app.evaluate(() => (globalThis as unknown as { opened: string[] }).opened),
      ).toEqual([]);

      // The same click, with the channel replaced by a recorder: proof that the preload really
      // forwarded a trusted gesture with the resolved URL, rather than the interceptor doing
      // nothing and every assertion above passing by accident.
      await app.evaluate(
        ({ ipcMain }, channel) => {
          const target = globalThis as unknown as { attempts: string[] };
          ipcMain.removeHandler(channel);
          ipcMain.handle(channel, async (_event, url: unknown) => {
            target.attempts.push(String(url));
            return false;
          });
        },
        openExternalChannel,
      );
      await page.click('#external-probe');
      await page.waitForTimeout(600);
      expect(
        await app.evaluate(() => (globalThis as unknown as { attempts: string[] }).attempts),
      ).toEqual(['https://example.com/']);

      // A synthetic click carries no user activation and is ignored before the IPC call (E7).
      await page.evaluate(() => document.getElementById('external-probe')?.click());
      await page.waitForTimeout(400);
      expect(
        await app.evaluate(() => (globalThis as unknown as { attempts: string[] }).attempts),
      ).toHaveLength(1);
      // The anchor never replaced the document either.
      expect(new URL(page.url()).protocol).toBe('app:');
      await expectAccessible(page, 'connect after refused external link');
    } finally {
      await close();
    }
  });
});
