import { stat } from 'node:fs/promises';
import { join } from 'node:path';
import { expect, test, type Locator, type Page } from '@playwright/test';
import { launchApp, signIn, waitForTracks } from '../support/app';
import { expectAccessible } from '../support/axe';
import { FIXTURES } from '../support/env';
import {
  apiRequest,
  importFile,
  login,
  pollUntil,
  queryDatabase,
  readStack,
  rescanLibrary,
  waitForImport,
  type StackState,
} from '../support/stack';

type FixtureTrack = {
  id: string;
  title: string;
  /** Relative to `data/library`, as Postgres stores it; the API never publishes it. */
  relativePath: string;
  absolutePath: string;
};

type IndexedRow = {
  id: string;
  title: string;
};

/**
 * Imports one committed fixture through the route the desktop upload engine uses, and reads the
 * facts the assertions need from both authorities: `GET /tracks/{id}` for what the client is
 * told, Postgres for the path the client is not told (ADR-0005's layout: `data/library/<path>`).
 *
 * The fixtures are `01-test-track`, `04-untagged` and `bomb-cover`: no other desktop journey
 * imports them. `02-mp3-track.mp3` is the upload scenario's dedupe subject and
 * `05-second-track.flac` one of its two successes, so importing either here would change what
 * `upload.spec.ts` observes; `03-alac.m4a` is rejected by the server on purpose.
 *
 * A fixture whose track already exists from an earlier attempt (a CI retry) comes back from
 * `POST /imports` as a success that reuses that row, so this helper is idempotent per run.
 */
async function importFixture(
  state: StackState,
  token: string,
  fixture: string,
): Promise<FixtureTrack> {
  const job = await importFile(state, token, join(FIXTURES, fixture));
  const finished = await waitForImport(state, token, job.importId);
  // `partial` is a terminal success with warnings (openapi `ImportStatus`): an untagged file and
  // a dropped cover both import, and both are the fixtures this journey needs.
  if (finished.trackId === null || (finished.status !== 'succeeded' && finished.status !== 'partial')) {
    throw new Error(`${fixture} did not import: ${JSON.stringify(finished)}`);
  }
  const detail = await apiRequest<IndexedRow>(state, `/tracks/${finished.trackId}`, { token });
  expect(detail.status, `${fixture} is readable straight after the import`).toBe(200);
  const paths = await queryDatabase<{ file_path: string }>(
    state,
    'SELECT file_path FROM tracks WHERE id = $1',
    [finished.trackId],
  );
  const relativePath = paths[0]?.file_path ?? '';
  expect(relativePath, `${fixture} has a file_path`).not.toEqual('');
  return {
    id: detail.body.id,
    title: detail.body.title,
    relativePath,
    absolutePath: join(state.dataDir, 'library', relativePath),
  };
}

/**
 * The row for one id, addressed by the `data-track-id` attribute the table already carries:
 * fixture titles are not unique (`bomb-cover.flac` shares `01-test-track.flac`'s tags), and an
 * assertion that silently matched two rows would prove less than it reads.
 */
function row(page: Page, id: string): Locator {
  return page.getByRole('table', { name: 'All tracks' }).locator(`tbody tr[data-track-id="${id}"]`);
}

/** The one dialog the product has for this action, wherever it was opened from. */
function confirmDialog(page: Page): Locator {
  return page.getByRole('dialog');
}

async function trackStatus(state: StackState, token: string, id: string): Promise<number> {
  const fetched = await apiRequest<unknown>(state, `/tracks/${id}`, { token });
  return fetched.status;
}

test('delete: the row action removes one track and its file, behind a typed word', async () => {
  const state = readStack();
  const token = (await login(state)).accessToken;
  const target = await importFixture(state, token, '01-test-track.flac');
  const launched = await launchApp();
  try {
    const { page } = launched;
    await signIn(page, state);
    await waitForTracks(page);

    const selectedRow = row(page, target.id);
    await expect(selectedRow).toHaveCount(1);
    await selectedRow.getByRole('button', { name: 'Remove from library' }).click();

    const dialog = confirmDialog(page);
    // One track names the title, not the count (DESIGN.md §6.4).
    await expect(dialog.getByRole('heading')).toHaveText(`Remove “${target.title}”?`);
    await expectAccessible(page, 'remove dialog');

    // Files are deleted by default, so the typed word is the only way forward and the confirm
    // button stays dead until it matches. Nothing has happened on disk while it is missing.
    const confirm = dialog.getByRole('button', { name: 'Remove and delete files' });
    await expect(confirm).toBeDisabled();
    expect(await trackStatus(state, token, target.id)).toBe(200);
    expect((await stat(target.absolutePath)).size).toBeGreaterThan(0);

    await dialog.getByLabel('Type DELETE to confirm').fill('DELETE');
    await expect(confirm).toBeEnabled();
    await confirm.click();
    await expect(dialog).toHaveCount(0);

    // Three authorities agree: the table, the index and the filesystem (AC-30).
    await expect(selectedRow).toHaveCount(0);
    await expect(
      page.getByRole('status').filter({ hasText: /^1 track removed, files deleted/ }),
    ).toBeVisible();
    expect(await trackStatus(state, token, target.id)).toBe(404);
    await expect(stat(target.absolutePath)).rejects.toMatchObject({ code: 'ENOENT' });
  } finally {
    await launched.close();
  }
});

test('delete: keeping the file leaves the index without it, and a rescan re-indexes it', async () => {
  const state = readStack();
  const token = (await login(state)).accessToken;
  const target = await importFixture(state, token, '04-untagged.mp3');
  const launched = await launchApp();
  try {
    const { page } = launched;
    await signIn(page, state);
    await waitForTracks(page);

    const removedRow = row(page, target.id);
    await expect(removedRow).toHaveCount(1);
    await removedRow.getByRole('button', { name: 'Remove from library' }).click();

    const dialog = confirmDialog(page);
    await expect(dialog.getByRole('heading')).toHaveText(`Remove “${target.title}”?`);
    // The checkbox is the control: switching it off drops the typed word, because nothing
    // irreversible is left to confirm (ADR-0019 §3).
    await dialog.getByRole('checkbox', { name: 'Also delete the audio files from the server' }).uncheck();
    await expect(dialog.getByLabel('Type DELETE to confirm')).toHaveCount(0);
    // One sentence that agrees with its count (`DESIGN.md` §6.4): the singular says "file stays …
    // adds it back". Asserted in full, because the wrong agreement is the defect this journey
    // found in its first run and a prefix would not catch a relapse.
    await expect(dialog).toContainText(
      'This removes 1 track from your library. The audio file stays on the server and a rescan adds it back.',
    );

    await dialog.getByRole('button', { name: 'Remove from library' }).click();
    await expect(dialog).toHaveCount(0);

    await expect(removedRow).toHaveCount(0);
    await expect(page.getByRole('status').filter({ hasText: /^1 track removed$/ })).toBeVisible();
    expect(await trackStatus(state, token, target.id)).toBe(404);
    // The bytes never leave the disk, which is the whole meaning of `deleteFiles: false`.
    const kept = await stat(target.absolutePath);
    expect(kept.size).toBeGreaterThan(0);

    // And the promise the dialog makes is kept: a rescan indexes the file again, under a new id,
    // because the row - not the file - was what went away (ADR-0005 holds the byte), which is
    // AC-30's last sentence. The rescan is the operator CLI, run against this suite's DATA_DIR.
    await rescanLibrary(state);
    const restored = await pollUntil(
      async () => {
        const rows = await queryDatabase<{ id: string; title: string }>(
          state,
          'SELECT id, title FROM tracks WHERE file_path = $1',
          [target.relativePath],
        );
        return rows[0] ?? null;
      },
      { timeoutMs: 120_000, intervalMs: 500, message: 'the rescan did not re-index the kept file' },
    );
    expect(restored.id).not.toBe(target.id);
    expect(await trackStatus(state, token, target.id)).toBe(404);
    expect(await trackStatus(state, token, restored.id)).toBe(200);

    // The re-indexed untagged file is low-confidence, so it is the row Needs review lists:
    // scan that route with its table populated, not the "Nothing to review" empty state.
    await page
      .getByRole('navigation', { name: 'Browse' })
      .getByRole('link', { name: 'Needs review' })
      .click();
    await expect(page.getByRole('heading', { name: 'Needs review' })).toBeVisible();
    const reviewTable = page.getByRole('table', { name: 'Needs review' });
    await expect(reviewTable.locator(`tbody tr[data-track-id="${restored.id}"]`)).toBeVisible();
    await expectAccessible(page, 'needs review list');
  } finally {
    await launched.close();
  }
});

test('delete: a Ctrl-click selection removes both rows and both files in one request', async () => {
  const state = readStack();
  const token = (await login(state)).accessToken;
  const aac = await importFixture(state, token, '06-aac-faststart.m4a');
  const bomb = await importFixture(state, token, 'bomb-cover.flac');
  const launched = await launchApp();
  try {
    const { page } = launched;
    await signIn(page, state);
    await waitForTracks(page);

    const first = row(page, aac.id);
    const second = row(page, bomb.id);
    await expect(first).toHaveCount(1);
    await expect(second).toHaveCount(1);

    // Control+click, not Control+A: the table owns the whole library, and the seeded track the
    // play, seek, offline and tag-edit journeys depend on is one Control+A away from the dialog.
    await first.click({ modifiers: ['Control'] });
    await second.click({ modifiers: ['Control'] });
    await expect(page.getByText('2 tracks selected')).toBeVisible();

    // Focus follows the click; putting it on a row makes the table's `Delete` handler the
    // target's ancestor, which is the condition its keydown guard checks for.
    await second.focus();
    await page.keyboard.press('Delete');

    const dialog = confirmDialog(page);
    // A batch names the count only, and the body repeats it (DESIGN.md §6.4's copy budget).
    await expect(dialog.getByRole('heading')).toHaveText('Remove 2 tracks?');
    await expect(dialog).toContainText(
      'This removes 2 tracks from your library and deletes the audio files from the server.',
    );
    await expectAccessible(page, 'delete selection dialog');

    const confirm = dialog.getByRole('button', { name: 'Remove and delete files' });
    await expect(confirm).toBeDisabled();
    await dialog.getByLabel('Type DELETE to confirm').fill('DELETE');
    await expect(confirm).toBeEnabled();
    await confirm.click();
    await expect(dialog).toHaveCount(0);

    await expect(first).toHaveCount(0);
    await expect(second).toHaveCount(0);
    await expect(
      page.getByRole('status').filter({ hasText: /^2 tracks removed, files deleted/ }),
    ).toBeVisible();
    for (const removed of [aac, bomb]) {
      expect(await trackStatus(state, token, removed.id)).toBe(404);
      await expect(stat(removed.absolutePath)).rejects.toMatchObject({ code: 'ENOENT' });
    }
  } finally {
    await launched.close();
  }
});
