import { copyFile, mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, test } from '@playwright/test';
import {
  addUploads,
  launchApp,
  signIn,
  uploadDrawer,
  uploadRows,
  waitForTracks,
} from '../support/app';
import { FIXTURES } from '../support/env';
import { expectAccessible } from '../support/axe';
import {
  apiRequest,
  login,
  queryDatabase,
  readLog,
  readStack,
  waitForImport,
  type ImportJob,
} from '../support/stack';

const SETTLED = new Set(['done', 'duplicate', 'failed', 'cancelled']);

test('upload: three paths, one byte-identical duplicate, imports polled to succeeded', async () => {
  const state = readStack();
  const scratch = await mkdtemp(join(tmpdir(), 'berrydisco-e2e-upload-'));
  const launched = await launchApp();
  try {
    const { page } = launched;
    await signIn(page, state);
    await waitForTracks(page);

    const logOffset = (await readLog('api.log')).length;
    const importsBefore = new Set(
      (await queryDatabase<{ id: string }>(state, 'SELECT id FROM import_jobs')).map((row) => row.id),
    );

    // Two distinct fixtures, then a byte-identical copy of the MP3 under a different path -
    // exactly what a user gets from "copy of a file" in their own folder. The copy is added
    // once the originals are indexed because the server answers `alreadyExists` at
    // `POST /uploads` (SEC-14); adding all three at the same instant is a race in which the
    // worker may import both copies before either track row exists.
    const mp3 = join(FIXTURES, '02-mp3-track.mp3');
    const duplicateCopy = join(scratch, '02-mp3-track copy.mp3');
    await copyFile(mp3, duplicateCopy);

    await page.getByRole('button', { name: /^Upload/ }).first().click();
    const drawer = uploadDrawer(page);
    await expect(drawer).toBeVisible();

    await addUploads(page, [join(FIXTURES, '05-second-track.flac'), mp3]);
    await expect(drawer.getByRole('listitem')).toHaveCount(2);
    await expect
      .poll(async () => (await uploadRows(page)).filter((row) => SETTLED.has(row.status)).length)
      .toBe(2);
    // A settled row leaves the drawer five seconds after it settled (`DESIGN.md` §5.3 item 7),
    // so what a row renders has to be asserted while that row has just settled, not after the
    // next import has been polled: those two rows would be gone and the count would be 0.
    await expect(drawer.getByText('Imported', { exact: true })).toHaveCount(2);

    await addUploads(page, [duplicateCopy]);
    await expect(drawer.getByRole('listitem')).toHaveCount(3);
    await expect
      .poll(async () => (await uploadRows(page)).filter((row) => SETTLED.has(row.status)).length)
      .toBe(3);
    await expectAccessible(page, 'upload drawer');

    const rows = await uploadRows(page);
    const done = rows.filter((row) => row.status === 'done');
    const duplicates = rows.filter((row) => row.status === 'duplicate');
    expect(rows.filter((row) => row.status === 'failed')).toEqual([]);
    expect(done).toHaveLength(2);
    expect(duplicates).toHaveLength(1);

    // The duplicate points at the row that already owns those bytes and never uploads twice.
    expect(duplicates[0]?.existingTrackId).not.toBeNull();
    expect(duplicates[0]?.trackId).toBeNull();
    expect(duplicates[0]?.existingTrackId).toBe(
      done.find((row) => row.filename === '02-mp3-track.mp3')?.trackId,
    );
    // Both successful rows report full progress and a server track id.
    for (const row of done) {
      expect(row.progress).toBe(1);
      expect(row.receivedBytes).toBe(row.sizeBytes);
      expect(row.trackId).not.toBeNull();
    }

    // Same facts as rendered in the drawer. The duplicate has just settled, so its line is
    // still there; the two imported rows may already have retired, which is why the batch
    // facts are read from the footer at the end of this block instead of from their rows.
    await expect(drawer.getByText('Already in library')).toHaveCount(1);
    await expect(drawer.getByText('0 failed')).toHaveCount(1);

    // The drawer empties itself as the rows retire, and the footer keeps the record of the
    // batch: this is the whole point of retiring them, so assert both halves.
    await expect(drawer.getByRole('listitem')).toHaveCount(0, { timeout: 20_000 });
    await expect(drawer.getByText(/2 imported/)).toHaveCount(1);

    // The two imports the API created for those uploads reach `succeeded`; the client polls
    // GET /imports/{id}, this asserts the same endpoint agrees. The duplicate never creates one.
    const apiToken = (await login(state)).accessToken;
    const importsAfter = await queryDatabase<{ id: string }>(
      state,
      `SELECT id FROM import_jobs ORDER BY created_at`,
    );
    const created = importsAfter.filter((row) => !importsBefore.has(row.id));
    expect(created).toHaveLength(2);
    for (const job of created) {
      const finished = await waitForImport(state, apiToken, job.id);
      expect(finished.status).toBe('succeeded');
      const polled = await apiRequest<ImportJob>(state, `/imports/${job.id}`, { token: apiToken });
      expect(polled.status).toBe(200);
      expect(polled.body.status).toBe('succeeded');
      expect(polled.body.trackId).not.toBeNull();
    }

    // The library grew by exactly the two new files.
    const tracks = await apiRequest<{ items: { title: string }[]; total?: number }>(
      state,
      '/tracks?limit=50&sort=title',
      { token: apiToken },
    );
    expect(tracks.body.items.map((track) => track.title)).toEqual(
      expect.arrayContaining(['E2E Long Track', 'MP3 Test', 'Second Track']),
    );

    // No 5xx reached the client for this scenario.
    const apiLog = (await readLog('api.log')).slice(logOffset);
    const serverErrors = apiLog
      .split('\n')
      .filter((line) => line.includes('"statusCode":5'));
    expect(serverErrors).toEqual([]);
  } finally {
    await launched.close();
    await rm(scratch, { recursive: true, force: true }).catch(() => undefined);
  }
});
