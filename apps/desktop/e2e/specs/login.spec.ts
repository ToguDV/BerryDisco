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
    await expect(page.getByRole('heading', { name: 'All tracks' })).toBeVisible();
    await expect(page.getByRole('table', { name: 'All tracks' })).toBeVisible();
    await expectAccessible(page, 'library');

    // Token custody: nothing the renderer persists may look like a JWT.
    const stored = await rendererStorage(page);
    expect(stored.filter((entry) => entry.includes('eyJ'))).toEqual([]);
  } finally {
    await launched.close();
  }
});
