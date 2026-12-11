import { renameSync } from 'node:fs';
import { join } from 'node:path';
import { expect, test } from '@playwright/test';
import { launchApp, signIn, waitForTracks } from '../support/app';
import { expectAccessible } from '../support/axe';
import { randomUUID } from 'node:crypto';
import {
  apiRequest,
  login,
  pollUntil,
  queryDatabase,
  readStack,
} from '../support/stack';

/**
 * M3 desktop surfaces, each gated on its capability: search (`GET /search`),
 * listening stats (`stats.detail`) and organise library (`library.organise`).
 * The seeded track is the subject of all three, because it is the one row the
 * stack guarantees; the organise journey additionally proves the file does not
 * move on the dry-run and moves only behind the typed word.
 */

test('search: the seeded track is found through the capability-gated surface', async () => {
  const state = readStack();
  expect(state.seeded, 'the stack seeds one track').not.toBeNull();
  const launched = await launchApp();
  try {
    const { page } = launched;
    await signIn(page, state);
    await waitForTracks(page);

    await page.getByRole('link', { name: 'Search' }).click();
    await page.getByRole('textbox', { name: 'Search' }).fill(state.seeded!.trackTitle);

    const table = page.getByRole('table', { name: 'Search tracks' });
    await expect(table.locator('tbody tr').first()).toBeVisible();
    await expect(table).toContainText(state.seeded!.trackTitle);
    await expectAccessible(page, 'search results');
  } finally {
    await launched.close();
  }
});

test('stats: a recorded play appears in Top tracks', async () => {
  const state = readStack();
  expect(state.seeded, 'the stack seeds one track').not.toBeNull();
  const token = (await login(state)).accessToken;
  const posted = await apiRequest(state, '/playback/events', {
    token,
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({
      events: [
        {
          eventId: randomUUID(),
          deviceId: randomUUID(),
          trackId: state.seeded!.trackId,
          startedAt: new Date().toISOString(),
          msPlayed: 30_000,
          completed: false,
          source: 'cli',
        },
      ],
    }),
  });
  expect(posted.status).toBe(202);

  const launched = await launchApp();
  try {
    const { page } = launched;
    await signIn(page, state);
    await waitForTracks(page);

    await page.getByRole('link', { name: 'Stats' }).click();
    await expect(page.getByRole('heading', { name: 'Top tracks', exact: true })).toBeVisible();
    // The same play lands in the current year's aggregate.
    await expect(page.getByRole('heading', { name: 'Year in review' })).toBeVisible();
    await expect(page.getByRole('heading', { name: 'By month' })).toBeVisible();
    // The recorded play's month row is titled by month name, not a bare month number
    // (unit-tested in lib/year-in-review.test.ts; asserted here end to end).
    const monthNames = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
    const currentMonth = monthNames[new Date().getMonth()]!;
    const byMonthSection = page.locator('section').filter({
      has: page.getByRole('heading', { name: 'By month' }),
    });
    await expect(byMonthSection.getByText(currentMonth, { exact: true })).toBeVisible();
    await expect(page.getByText(state.seeded!.trackTitle, { exact: true }).first()).toBeVisible();
    await expectAccessible(page, 'stats lists');
  } finally {
    await launched.close();
  }
});

test('radio: the album page starts radio from the album seed', async () => {
  const state = readStack();
  expect(state.seeded, 'the stack seeds one track').not.toBeNull();
  const launched = await launchApp();
  try {
    const { page } = launched;
    await signIn(page, state);
    await waitForTracks(page);

    await page.getByRole('link', { name: 'Albums' }).click();
    await page.getByText(state.seeded!.albumTitle, { exact: true }).first().click();
    const radio = page.getByRole('button', { name: 'Play radio' });
    await expect(radio).toBeVisible();
    await radio.click();
    // Assert the outcome, not the album page's own track table (which renders the seeded
    // title before any click): radio must queue the track and name the album as the
    // player's context. An empty radio list queues nothing and both assertions fail.
    await expect(page.locator('.player-title')).toContainText(state.seeded!.trackTitle);
    await expect(page.locator('.player-sub')).toContainText(state.seeded!.albumTitle);
    await page.getByRole('button', { name: /Queue/ }).click();
    const queuePanel = page.getByRole('region', { name: 'Queue' });
    await expect(queuePanel).toContainText(state.seeded!.trackTitle);
    await expect(queuePanel).toContainText(/Similar tracks|Because you play|Rediscover|From your library/);
    await queuePanel.getByRole('button', { name: 'Close' }).click();
    await expectAccessible(page, 'album radio');
  } finally {
    await launched.close();
  }
});

test('radio: the artist page starts radio from the artist seed', async () => {
  const state = readStack();
  expect(state.seeded, 'the stack seeds one track').not.toBeNull();
  const launched = await launchApp();
  try {
    const { page } = launched;
    await signIn(page, state);
    await waitForTracks(page);

    await page.getByRole('link', { name: 'Albums' }).click();
    await page.getByText(state.seeded!.albumTitle, { exact: true }).first().click();
    await page.getByRole('link', { name: state.seeded!.artistName, exact: true }).click();
    await expect(page.getByRole('heading', { name: state.seeded!.artistName, exact: true })).toBeVisible();
    const radio = page.getByRole('button', { name: 'Play radio' });
    await expect(radio).toBeVisible();
    await radio.click();
    // Same outcome assertion as the album seed: the player names the seeded track under
    // the artist's context, which the artist page's own track table also renders — an
    // empty artist-radio list queues nothing and both assertions fail.
    await expect(page.locator('.player-title')).toContainText(state.seeded!.trackTitle);
    await expect(page.locator('.player-sub')).toContainText(state.seeded!.artistName);
    await page.getByRole('button', { name: /Queue/ }).click();
    const queuePanel = page.getByRole('region', { name: 'Queue' });
    await expect(queuePanel).toContainText(state.seeded!.trackTitle);
    await expect(queuePanel).toContainText(/Similar tracks|Because you play|Rediscover|From your library/);
    await queuePanel.getByRole('button', { name: 'Close' }).click();
    await expectAccessible(page, 'artist radio');
  } finally {
    await launched.close();
  }
});

test('organise: the dry-run moves nothing and apply waits for the typed word', async () => {
  const state = readStack();
  expect(state.seeded, 'the stack seeds one track').not.toBeNull();
  const rows = await queryDatabase<{ file_path: string }>(
    state,
    'SELECT file_path FROM tracks WHERE id = $1',
    [state.seeded!.trackId],
  );
  const originalPath = rows[0]?.file_path ?? '';
  expect(originalPath).not.toEqual('');
  const wrongRelative = 'e2e-wrong-name.flac';
  const wrongAbsolute = join(state.dataDir, 'library', wrongRelative);
  renameSync(join(state.dataDir, 'library', originalPath), wrongAbsolute);
  await queryDatabase(state, 'UPDATE tracks SET file_path = $1 WHERE id = $2', [
    wrongRelative,
    state.seeded!.trackId,
  ]);

  const launched = await launchApp();
  try {
    const { page } = launched;
    await signIn(page, state);
    await waitForTracks(page);

    await page.getByRole('link', { name: 'Settings' }).click();
    await expect(page.getByRole('heading', { name: 'Settings' })).toBeVisible();
    await expect(page.getByText('Token storage')).toBeVisible();
    await expectAccessible(page, 'settings');
    await page.getByRole('button', { name: 'Organise library' }).click();
    await expect(page.getByRole('heading', { name: 'Organise library' })).toBeVisible();
    // The dry-run diff names both paths, and nothing has moved yet.
    await expect(page.locator('body')).toContainText(wrongRelative);
    const before = await queryDatabase<{ file_path: string }>(
      state,
      'SELECT file_path FROM tracks WHERE id = $1',
      [state.seeded!.trackId],
    );
    expect(before[0]?.file_path).toBe(wrongRelative);
    await expectAccessible(page, 'organise plan');

    await page.getByRole('button', { name: /^Organise 1 track$/ }).click();
    const dialog = page.getByRole('dialog');
    const confirm = dialog.getByRole('button', { name: 'Organise library' });
    await expect(confirm).toBeDisabled();
    await dialog.getByLabel('Type ORGANISE to confirm').fill('ORGANISE');
    await expect(confirm).toBeEnabled();
    await expectAccessible(page, 'organise dialog');
    await confirm.click();
    await expect(dialog).toHaveCount(0);

    // The worker recomputes the plan and renames; the index follows the file.
    const moved = await pollUntil(
      async () => {
        const current = await queryDatabase<{ file_path: string }>(
          state,
          'SELECT file_path FROM tracks WHERE id = $1',
          [state.seeded!.trackId],
        );
        return current[0] && current[0].file_path !== wrongRelative ? current[0] : null;
      },
      { timeoutMs: 120_000, intervalMs: 500, message: 'the organise job did not move the file' },
    );
    expect(moved.file_path).not.toBe(wrongRelative);
  } finally {
    await launched.close();
  }
});
