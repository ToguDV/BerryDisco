import { createHash } from 'node:crypto';
import { readFile, readdir, stat } from 'node:fs/promises';
import { join, relative } from 'node:path';
import { expect, test } from '@playwright/test';
import { parseFile } from 'music-metadata';
import { launchApp, signIn, waitForTracks } from '../support/app';
import { expectAccessible } from '../support/axe';
import { apiRequest, login, pollUntil, readStack, type StackState } from '../support/stack';

type TagWriteStatus = 'none' | 'pending' | 'running' | 'written' | 'failed' | 'unsupported';

interface TrackDetail {
  id: string;
  title: string;
  albumTitle: string;
  sha256: string;
  tagWriteStatus?: TagWriteStatus;
  tagWriteError?: string | null;
}

interface TrackList {
  items: TrackDetail[];
}

/**
 * Every relative path under `data/library`.
 *
 * This used to snapshot `{path, size}` and assert both were unchanged after an edit, which is the
 * opposite of what the product guarantees: ADR-0015 §2 rewrites the file atomically, so the size
 * and the mtime *must* change. It only passed while the `tags.write` job had not landed yet. The
 * guarantee that survives is about the path: an edit never renames, moves or duplicates a file.
 */
async function libraryPaths(root: string): Promise<string[]> {
  const found: string[] = [];
  const walk = async (directory: string): Promise<void> => {
    const children = await readdir(directory, { withFileTypes: true });
    for (const child of children) {
      const full = join(directory, child.name);
      if (child.isDirectory()) await walk(full);
      else found.push(relative(root, full));
    }
  };
  await walk(root);
  return found.sort((left, right) => left.localeCompare(right));
}

function digest(bytes: Buffer): string {
  return createHash('sha256').update(bytes).digest('hex');
}

/**
 * The library file whose bytes are the ones the index reports for the track.
 *
 * `Track` does not publish `filePath` (the contract keeps it out of the API), so the digest is how
 * the test pins down *which* file a track is before the edit and follows that same path afterwards.
 */
async function fileWithDigest(root: string, expected: string): Promise<string> {
  for (const path of await libraryPaths(root)) {
    if (digest(await readFile(join(root, path))) === expected) return path;
  }
  throw new Error(`no file under ${root} hashes to ${expected}`);
}

async function track(state: StackState, token: string, trackId: string): Promise<TrackDetail> {
  const response = await apiRequest<TrackDetail>(state, `/tracks/${trackId}`, { token });
  expect(response.status).toBe(200);
  return response.body;
}

test('tag edit: the album rename reaches the file in place and never moves it', async () => {
  const state = readStack();
  const trackId = state.seeded?.trackId ?? '';
  expect(trackId).not.toEqual('');

  const libraryRoot = join(state.dataDir, 'library');
  const launched = await launchApp();
  try {
    const { page } = launched;
    const token = (await login(state)).accessToken;
    const seeded = await track(state, token, trackId);
    const originalTitle = seeded.albumTitle;
    const trackTitle = seeded.title;
    const renamed = 'Album Retitled';
    // `none` = imported and never edited; the write-back below is what changes that.
    expect(['none', 'written']).toContain(seeded.tagWriteStatus ?? 'none');
    const originalSha = seeded.sha256;
    const originalPath = await fileWithDigest(libraryRoot, originalSha);
    const pathsBefore = await libraryPaths(libraryRoot);

    await signIn(page, state);
    await waitForTracks(page);

    await page
      .getByRole('navigation', { name: 'Browse' })
      .getByRole('link', { name: 'Albums' })
      .click();
    await expect(page.getByRole('heading', { name: 'Albums' })).toBeVisible();
    const albumCard = page.getByRole('link').filter({ hasText: originalTitle });
    await expect(albumCard).toHaveCount(1);
    // The albums list itself, with the seeded album's card on it — not the empty state.
    await expectAccessible(page, 'albums list');
    await albumCard.click();

    await expect(page.getByRole('heading', { name: originalTitle })).toBeVisible();
    await page.getByRole('button', { name: trackTitle, exact: true }).click();

    const panel = page.getByRole('region', { name: 'Track details' });
    await expect(panel.getByLabel('Album')).toHaveValue(originalTitle);
    await expectAccessible(page, 'track details');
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

    // The edit is in the index, not only on the screen: the list endpoint agrees (ADR-0015 §4).
    const listed = await apiRequest<TrackList>(state, '/tracks?limit=50&sort=title', { token });
    const listedTrack = listed.body.items.find((item) => item.id === trackId);
    expect(listedTrack?.albumTitle).toBe(renamed);
    expect(listedTrack?.title).toBe(trackTitle);

    // Poll the status the contract tells clients to poll (`docs/api/API.md` §8.1) with a deadline
    // instead of a sleep; `written` means the file and the index agree.
    const settled = await pollUntil(
      async () => {
        const current = await track(state, token, trackId);
        const status = current.tagWriteStatus ?? 'none';
        if (status === 'pending' || status === 'running') return null;
        return current;
      },
      { timeoutMs: 120_000, intervalMs: 250, message: 'tagWriteStatus never settled' },
    );
    expect(settled.tagWriteStatus, settled.tagWriteError ?? '').toBe('written');
    expect(settled.tagWriteError ?? null).toBeNull();

    // The path is unchanged and nothing was duplicated: the tree is exactly what it was. A stray
    // `<name>.berrydisco-*.tmp` left by a crashed write would show up here too.
    expect(await libraryPaths(libraryRoot)).toEqual(pathsBefore);

    // ...and the bytes are the ones the API now reports, at that same path (the digest lineage).
    const absolute = join(libraryRoot, originalPath);
    const onDisk = await readFile(absolute);
    expect(digest(onDisk)).toBe(settled.sha256);
    expect(settled.sha256).not.toBe(originalSha);
    expect((await stat(absolute)).size).toBe(onDisk.length);

    // The embedded tags match the edit, read by an independent parser (ADR-0015 §2 step 5).
    const parsed = await parseFile(absolute, { duration: false });
    expect(parsed.common.album).toBe(renamed);
    expect(parsed.common.title).toBe(trackTitle);
    // The audio payload survived the rewrite: the file is still playable end to end.
    expect(parsed.format.duration ?? 0).toBeGreaterThan(10);

    // And the index agrees with the file, so this is not a client-only illusion.
    expect(settled.albumTitle).toBe(renamed);
    expect(settled.title).toBe(trackTitle);
  } finally {
    await launched.close();
  }
});
