import { expect, test } from '@playwright/test';
import { launchApp, mediaSnapshot, recordMedia, signIn, waitForTracks } from '../support/app';
import { expectAccessible } from '../support/axe';
import { readStack } from '../support/stack';

test('play: clicking a track advances currentTime and the element reaches canplay', async () => {
  const state = readStack();
  const launched = await launchApp();
  try {
    const { page } = launched;
    await signIn(page, state);
    await waitForTracks(page);
    await recordMedia(page);

    const table = page.getByRole('table', { name: 'All tracks' });
    const row = table.locator('tbody tr', { hasText: 'E2E Long Track' });
    await expect(row).toHaveCount(1);
    await row.dblclick();

    // The player requests the track through the loopback media proxy, not from the API origin.
    await expect
      .poll(async () => (await mediaSnapshot(page)).currentSrc, { timeout: 30_000 })
      .toContain('/stream/');
    await expect.poll(async () => (await mediaSnapshot(page)).events, { timeout: 30_000 }).toContain(
      'canplay',
    );

    const started = await mediaSnapshot(page);
    expect(started.duration).toBeGreaterThan(20);
    expect(started.paused).toBe(false);
    expect(started.events.some((event) => event === 'error')).toBe(false);

    // currentTime advances: the decoder is actually running, not just buffered.
    await expect
      .poll(async () => (await mediaSnapshot(page)).currentTime, { timeout: 30_000 })
      .toBeGreaterThan(0.5);

    const player = page.getByRole('region', { name: 'Player' });
    await expect(player.getByText('E2E Long Track')).toBeVisible();
    await expect(player.getByRole('button', { name: 'Pause' })).toBeVisible();
    await expectAccessible(page, 'player');
  } finally {
    await launched.close();
  }
});
