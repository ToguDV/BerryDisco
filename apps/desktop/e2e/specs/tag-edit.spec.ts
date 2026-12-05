import { readdir, stat } from 'node:fs/promises';
import { join, relative } from 'node:path';
import { expect, test } from '@playwright/test';
import { launchApp, signIn, waitForTracks } from '../support/app';
import { apiRequest, login, readStack } from '../support/stack';

interface TreeEntry {
  path: string;
  size: number;
}

interface TrackRow {
  id: string;
  title: string;
  albumTitle: string;
}

/** Every file under `data/library`, so a silent move or rewrite shows up as a diff. */
async function snapshotLibrary(root: string): Promise<TreeEntry[]> {
  const entries: TreeEntry[] = [];
  const walk = async (directory: string): Promise<void> => {
    const children = await readdir(directory, { withFileTypes: true });
    for (const child of children) {
      const full = join(directory, child.name);
      if (child.isDirectory()) await walk(full);
      else if (child.isFile()) entries.push({ path: relative(root, full), size: (await stat(full)).size });
    }
  };
  await walk(root);
  return entries.sort((left, right) => left.path.localeCompare(right.path));
}

test('tag edit: the album rename updates the list and never moves the file', async () => {
  const state = readStack();
  const trackId = state.seeded?.trackId ?? '';
  expect(trackId).not.toEqual('');

  const libraryRoot = join(state.dataDir, 'library');
  const launched = await launchApp();
  try {
    const { page } = launched;
    const token = (await login(state)).accessToken;
    const seeded = await apiRequest<TrackRow>(state, `/tracks/${trackId}`, { token });
    const originalTitle = seeded.body.albumTitle;
    const trackTitle = seeded.body.title;
    const renamed = 'Album Retitled';

    await signIn(page, state);
    await waitForTracks(page);

    // ADR-0005: the filesystem is the payload, Postgres is the index. Record it first.
    const before = await snapshotLibrary(libraryRoot);
    expect(before.length).toBeGreaterThan(0);

    await page
      .getByRole('navigation', { name: 'Browse' })
      .getByRole('link', { name: 'Albums' })
      .click();
    await expect(page.getByRole('heading', { name: 'Albums' })).toBeVisible();
    const albumCard = page.getByRole('link').filter({ hasText: originalTitle });
    await expect(albumCard).toHaveCount(1);
    await albumCard.click();

    await expect(page.getByRole('heading', { name: originalTitle })).toBeVisible();
    await page.getByRole('button', { name: trackTitle }).click();

    const panel = page.getByRole('region', { name: 'Track details' });
    await expect(panel.getByLabel('Album')).toHaveValue(originalTitle);
    await panel.getByLabel('Album').fill(renamed);
    await panel.getByRole('button', { name: 'Save changes' }).click();

    await expect(page.getByText('Track saved')).toBeVisible();
    await expect(panel).toHaveCount(0);

    // The album list re-reads the index and shows the new name; the old name is gone.
    await page
      .getByRole('navigation', { name: 'Browse' })
      .getByRole('link', { name: 'Albums' })
      .click();
    await expect(page.getByRole('heading', { name: 'Albums' })).toBeVisible();
    await expect(page.getByRole('link').filter({ hasText: renamed })).toHaveCount(1);
    await expect(page.getByRole('link').filter({ hasText: originalTitle })).toHaveCount(0);

    // The index changed, the bytes did not move: same relative paths, same sizes.
    const after = await snapshotLibrary(libraryRoot);
    expect(after).toEqual(before);

    // And the server agrees, so this is not a client-only illusion.
    const updated = await apiRequest<TrackRow>(state, `/tracks/${trackId}`, { token });
    expect(updated.body.title).toBe(trackTitle);
    expect(updated.body.albumTitle).toBe(renamed);
  } finally {
    await launched.close();
  }
});
