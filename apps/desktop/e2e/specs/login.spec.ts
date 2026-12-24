import { expect, test } from '@playwright/test';
import { connectToServer, launchApp, rendererStorage, submitCredentials } from '../support/app';
import { expectAccessible } from '../support/axe';
import { ADMIN_EMAIL, ADMIN_PASSWORD } from '../support/env';
import { readStack } from '../support/stack';

test('login: wrong password is generic, the right one reaches the library', async () => {
  const state = readStack();
  const launched = await launchApp();
  try {
    const { page } = launched;

    await expect(page.getByRole('heading', { name: 'Connect' })).toBeVisible();
    await expectAccessible(page, 'connect');

    // Packaging smoke (TESTING.md §7.4), folded in because this is the first window of the
    // unpacked binary: the renderer gets the contextBridge surface and nothing else.
    const isolation = await page.evaluate(() => ({
      bridge: typeof (window as unknown as { berry?: unknown }).berry,
      require: typeof (window as unknown as { require?: unknown }).require,
      process: typeof (window as unknown as { process?: unknown }).process,
    }));
    expect(isolation).toEqual({ bridge: 'object', require: 'undefined', process: 'undefined' });
    await connectToServer(page, state.baseUrl);

    await submitCredentials(page, ADMIN_EMAIL, 'definitely-not-the-password');
    const alert = page.getByRole('alert');
    await expect(alert).toContainText('Email or password is wrong.');
    // The same message for every credential failure: no field identification, no lockout hint.
    await expect(alert).not.toContainText(/not found|unknown user|locked|attempts/i);
    await expect(page.getByRole('heading', { name: 'Sign in' })).toBeVisible();

    await page.getByLabel('Password').fill(ADMIN_PASSWORD);
    await page.getByRole('button', { name: 'Sign in' }).click();
    // Afterglow lands on Home (`/`); the library table stays at `/tracks`.
    await expect(page.getByRole('heading', { name: /Welcome back/ })).toBeVisible();
    await expectAccessible(page, 'home');

    // Command palette: Ctrl/Cmd+K opens from the shell, Escape closes it.
    await page.keyboard.press('Control+K');
    const palette = page.getByRole('dialog', { name: 'Command palette' });
    await expect(palette).toBeVisible();
    await expect(palette.getByRole('combobox', { name: 'Command palette' })).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(palette).toHaveCount(0);

    const browse = page.getByRole('navigation', { name: 'Browse' });
    await browse.getByRole('link', { name: 'Tracks' }).click();
    await expect(page.getByRole('heading', { name: 'All tracks' })).toBeVisible();
    await expect(page.getByRole('table', { name: 'All tracks' })).toBeVisible();
    await expectAccessible(page, 'library');

    // The browse routes this journey passes anyway, reached through the sidebar the app
    // renders: artists and genres with the seeded library's rows on them (the first entity
    // link visible, not the "No artists/genres yet" empty state), scanned before going on.
    await browse.getByRole('link', { name: 'Artists' }).click();
    await expect(page.getByRole('heading', { name: 'Artists' })).toBeVisible();
    await expect(page.locator('main .entity-list a').first()).toBeVisible();
    await expectAccessible(page, 'artists list');

    await browse.getByRole('link', { name: 'Genres' }).click();
    await expect(page.getByRole('heading', { name: 'Genres' })).toBeVisible();
    await expect(page.locator('main .entity-list a').first()).toBeVisible();
    await expectAccessible(page, 'genres list');

    // Token custody: nothing the renderer persists may look like a JWT.
    const stored = await rendererStorage(page);
    expect(stored.filter((entry) => entry.includes('eyJ'))).toEqual([]);
  } finally {
    await launched.close();
  }
});
