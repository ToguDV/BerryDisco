import { expect, test } from '@playwright/test';
import { launchApp, mediaSnapshot, recordMedia, signIn, waitForTracks } from '../support/app';
import { expectAccessible } from '../support/axe';
import { readStack } from '../support/stack';

test('playback modes: repeat-one restarts the same track at its end; shuffle toggles pressed', async () => {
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
    await expect.poll(async () => (await mediaSnapshot(page)).events, { timeout: 30_000 }).toContain(
      'canplay',
    );
    await expect.poll(async () => (await mediaSnapshot(page)).paused, { timeout: 30_000 }).toBe(false);

    const player = page.getByRole('region', { name: 'Player' });
    const shuffle = player.getByRole('button', { name: 'Shuffle' });
    await expect(shuffle).toBeEnabled();
    await shuffle.click();
    await expect(shuffle).toHaveAttribute('aria-pressed', 'true');

    // off → all → one: two clicks land on repeat-one, named by its accessible label.
    const repeat = player.getByRole('button', { name: 'Repeat' });
    await repeat.click();
    await expect(player.getByRole('button', { name: 'Repeat all' })).toHaveAttribute(
      'aria-pressed',
      'true',
    );
    await player.getByRole('button', { name: 'Repeat all' }).click();
    await expect(player.getByRole('button', { name: 'Repeat one' })).toHaveAttribute(
      'aria-pressed',
      'true',
    );

    // Jump to the last fraction of a second: the natural end fires `ended`, and repeat-one
    // must restart this element in place instead of advancing the (shuffled) queue.
    const beforeSrc = (await mediaSnapshot(page)).currentSrc;
    await page.evaluate(() => {
      const audio = document.querySelector('audio');
      if (!audio || !Number.isFinite(audio.duration)) throw new Error('audio not seekable');
      audio.currentTime = Math.max(0, audio.duration - 0.3);
    });

    await expect.poll(async () => (await mediaSnapshot(page)).events, { timeout: 30_000 }).toContain(
      'ended',
    );
    await expect
      .poll(
        async () => {
          const snap = await mediaSnapshot(page);
          return snap.paused === false && snap.currentTime < snap.duration - 2;
        },
        { timeout: 30_000 },
      )
      .toBe(true);
    const after = await mediaSnapshot(page);
    expect(after.currentSrc).toBe(beforeSrc);
    await expect(player.getByText('E2E Long Track')).toBeVisible();
    await expectAccessible(page, 'playback-modes');
  } finally {
    await launched.close();
  }
});
