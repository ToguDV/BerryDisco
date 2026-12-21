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
    await row.hover();
    await row.getByRole('button', { name: 'Play E2E Long Track' }).click();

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

    // The thumbnail control mirrors the current row: Pause while playing, Play once paused,
    // and clicking it toggles playback without restarting the queue.
    await expect(row.getByRole('button', { name: 'Pause E2E Long Track' })).toBeVisible();
    await row.getByRole('button', { name: 'Pause E2E Long Track' }).click();
    await expect(row.getByRole('button', { name: 'Play E2E Long Track' })).toBeVisible();
    await expect.poll(async () => (await mediaSnapshot(page)).paused).toBe(true);
    await row.getByRole('button', { name: 'Play E2E Long Track' }).click();
    await expect(row.getByRole('button', { name: 'Pause E2E Long Track' })).toBeVisible();
    await expect.poll(async () => (await mediaSnapshot(page)).paused).toBe(false);

    // Space is Play/Pause even while a non-player button has focus, and it never activates
    // that button (the upload drawer must stay closed).
    const upload = page.getByRole('button', { name: /^Upload/ }).first();
    await upload.focus();
    await page.keyboard.press('Space');
    await expect(player.getByRole('button', { name: 'Play' })).toBeVisible();
    await expect(row.getByRole('button', { name: 'Play E2E Long Track' })).toBeVisible();
    await expect(page.locator('section[aria-label="Uploads"]')).toHaveCount(0);
    await expect.poll(async () => (await mediaSnapshot(page)).paused).toBe(true);

    await page.keyboard.press('Space');
    await expect(player.getByRole('button', { name: 'Pause' })).toBeVisible();
    await expect(row.getByRole('button', { name: 'Pause E2E Long Track' })).toBeVisible();
    await expect.poll(async () => (await mediaSnapshot(page)).paused).toBe(false);
    const resumedAt = (await mediaSnapshot(page)).currentTime;
    await expect
      .poll(async () => (await mediaSnapshot(page)).currentTime, { timeout: 30_000 })
      .toBeGreaterThan(resumedAt + 0.2);
    await expectAccessible(page, 'player');
  } finally {
    await launched.close();
  }
});
