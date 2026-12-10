import { expect, test } from '@playwright/test';
import { launchApp, rendererStorage, signIn, waitForTracks } from '../support/app';
import { expectAccessible } from '../support/axe';
import {
  apiRequest,
  login,
  readStack,
  restartApi,
  stopApi,
  writeStack,
  type StackState,
} from '../support/stack';

interface TrackRow {
  id: string;
  title: string;
  albumTitle: string;
}

test('offline: the banner appears, the retry restores the UI, nothing is queued', async () => {
  const state = readStack();
  const trackId = state.seeded?.trackId ?? '';
  expect(trackId).not.toEqual('');

  const launched = await launchApp();
  let current: StackState = state;
  try {
    const { page } = launched;
    const token = (await login(state)).accessToken;
    const seeded = await apiRequest<TrackRow>(state, `/tracks/${trackId}`, { token });
    const trackTitle = seeded.body.title;
    const albumTitle = seeded.body.albumTitle;

    await signIn(page, current);
    await waitForTracks(page);

    // Open the track detail panel while the API is still up, so the form has data to edit.
    await page.getByRole('button', { name: trackTitle }).click();
    const panel = page.getByRole('region', { name: 'Track details' });
    await expect(panel.getByLabel('Album')).toHaveValue(albumTitle);

    // --- the API goes away -------------------------------------------------
    current = await stopApi(current);
    writeStack(current);

    // A mutation attempted while offline surfaces an error; it is never buffered for replay.
    await panel.getByLabel('Album').fill('Offline Rename Attempt');
    await panel.getByRole('button', { name: 'Save changes' }).click();
    await expect(panel.getByRole('alert')).toContainText('No response from that address.');
    await page.keyboard.press('Escape');

    // Keep the app on screen but force every query to run again: a renderer reload, the way a
    // user's machine wakes up with the server already down.
    await page.reload();
    await page.getByRole('heading', { name: 'All tracks' }).waitFor();

    // Offline state: the sidebar badge flips and the route shows an error with a retry.
    await expect(page.getByText(/·\s*offline/)).toBeVisible();
    const banner = page.getByRole('alert');
    await expect(banner).toContainText('No response from that address.');
    await expect(banner.getByRole('button', { name: 'Retry' })).toBeVisible();
    await expect(page.getByRole('table', { name: 'All tracks' })).toHaveCount(0);
    await expectAccessible(page, 'offline library');

    // --- the API comes back ------------------------------------------------
    current = await restartApi(current);
    writeStack(current);

    await banner.getByRole('button', { name: 'Retry' }).click();
    await expect(page.getByRole('table', { name: 'All tracks' })).toBeVisible();
    await expect(page.getByRole('alert')).toHaveCount(0);

    // The sidebar badge is driven by the stats query (60 s staleTime), so the retry alone does
    // not flip it back; a fresh render is the next point at which the shell refetches.
    await page.reload();
    await expect(page.getByText(/·\s*online/)).toBeVisible();
    await waitForTracks(page);

    // Nothing was silently queued: the server never saw the rename attempt, the retried page
    // still shows the old album name, and the renderer holds neither a pending mutation nor a
    // token of its own.
    const after = await apiRequest<TrackRow>(current, `/tracks/${trackId}`, {
      token: (await login(current)).accessToken,
    });
    expect(after.status).toBe(200);
    expect(after.body.albumTitle).toBe(albumTitle);
    expect(await rendererStorage(page)).toEqual([]);
    await expect(
      page
        .getByRole('table', { name: 'All tracks' })
        .locator('tbody tr', { hasText: trackTitle })
        .getByText(albumTitle),
    ).toHaveCount(1);
  } finally {
    // Never leave the stack down for the next scenario.
    if (!current.apiPid) {
      current = await restartApi(current);
      writeStack(current);
    }
    await launched.close();
  }
});
