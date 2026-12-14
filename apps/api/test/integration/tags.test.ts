import { createHash, randomUUID } from 'node:crypto';
import { chmod, lstat, readFile, readdir, rm, stat, symlink, writeFile } from 'node:fs/promises';
import { dirname } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { parseFile } from 'music-metadata';
import { scanLibrary } from '../../../worker/src/import.js';
import { reapTagWrites } from '../../../worker/src/tag-write.js';
import type { Track } from '@berrydisco/contracts';
import { fixture } from '@berrydisco/test-utils';
import {
  call,
  createHarness,
  login,
  uploadFixture,
  type Harness,
} from '../helpers.js';

interface TrackPatchResponse {
  id: string;
  title: string;
  albumTitle: string;
  sha256: string;
  tagWriteStatus?: string;
  tagWriteError?: string | null;
}

describe('tag write-back', () => {
  let h: Harness;
  let token: string;
  let trackId: string;
  let filePath: string;
  let absolutePath: string;
  let originalSha: string;
  let editedSha: string;

  const getTrack = async (): Promise<TrackPatchResponse> => {
    const response = await call<TrackPatchResponse>(h.baseUrl, 'GET', `/tracks/${trackId}`, {
      token,
    });
    expect(response.status).toBe(200);
    return response.body;
  };

  beforeAll(async () => {
    h = await createHarness();
    token = (await login(h.baseUrl)).accessToken;
    const uploaded = await uploadFixture(h.baseUrl, token, '01-test-track.flac');
    originalSha = uploaded.sha256;
    const rows = await h.sql<{ id: string; file_path: string }[]>`
      SELECT id, file_path FROM tracks LIMIT 1
    `;
    trackId = rows[0]!.id;
    filePath = rows[0]!.file_path;
    absolutePath = `${h.dataDir}/library/${filePath}`;
  });

  afterAll(async () => {
    await h.close();
  });

  it('returns before the file is written and reports the pending state', async () => {
    const response = await call<TrackPatchResponse>(h.baseUrl, 'PATCH', `/tracks/${trackId}`, {
      token,
      body: { title: 'Edited Title', album: 'Edited Album', year: 1992 },
    });
    expect(response.status).toBe(200);
    expect(response.body.title).toBe('Edited Title');
    // The request must not wait for disk I/O: the row is the durable record and
    // the job runs behind it (ADR-0015 §4).
    expect(response.body.tagWriteStatus).toBe('pending');
    expect(response.body.tagWriteError).toBeNull();
  });

  it('writes the tags into the FLAC file and updates the digest', async () => {
    await h.awaitTagWrites();
    const track = await getTrack();
    expect(track.tagWriteStatus).toBe('written');
    expect(track.sha256).not.toBe(originalSha);

    const parsed = await parseFile(absolutePath, { duration: false });
    expect(parsed.common.title).toBe('Edited Title');
    expect(parsed.common.album).toBe('Edited Album');
    expect(parsed.common.year).toBe(1992);
    // The cover and the audio frames are still there.
    expect(parsed.common.picture?.length ?? 0).toBeGreaterThan(0);
    expect(parsed.format.duration ?? 0).toBeGreaterThan(1);

    const onDisk = await readFile(absolutePath);
    expect(createHash('sha256').update(onDisk).digest('hex')).toBe(track.sha256);
    editedSha = track.sha256;
    // The path never changes: only the bytes do.
    const row = await h.sql<{ file_path: string }[]>`
      SELECT file_path FROM tracks WHERE id = ${trackId}
    `;
    expect(row[0]!.file_path).toBe(filePath);
  });

  it('still reports a duplicate for the edited bytes and for the pre-edit copy', async () => {
    const edited = await call<{ alreadyExists: boolean; existingTrackId: string | null }>(
      h.baseUrl,
      'POST',
      '/uploads',
      {
        token,
        headers: { 'idempotency-key': randomUUID() },
        body: {
          filename: 'edited.flac',
          sizeBytes: (await stat(absolutePath)).size,
          sha256: editedSha,
        },
      },
    );
    expect(edited.status).toBe(201);
    expect(edited.body.alreadyExists).toBe(true);
    expect(edited.body.existingTrackId).toBe(trackId);

    // The bytes the user uploaded before the edit are in the digest history.
    const preEdit = await call<{ alreadyExists: boolean; existingTrackId: string | null }>(
      h.baseUrl,
      'POST',
      '/uploads',
      {
        token,
        headers: { 'idempotency-key': randomUUID() },
        body: { filename: 'original.flac', sizeBytes: 41552, sha256: originalSha },
      },
    );
    expect(preEdit.status).toBe(201);
    expect(preEdit.body.alreadyExists).toBe(true);
    expect(preEdit.body.existingTrackId).toBe(trackId);
  });

  it('recognises a pre-edit copy that reappears on disk as the same track', async () => {
    const before = await h.sql<{ count: number }[]>`SELECT count(*)::int AS count FROM tracks`;
    const stray = `${h.dataDir}/library/Stray Copy.flac`;
    await writeFile(stray, await readFile(fixture('01-test-track.flac')));
    const result = await scanLibrary(h.workerCtx);
    expect(result.imported).toBe(0);
    expect(result.errors).toEqual([]);
    const after = await h.sql<{ count: number }[]>`SELECT count(*)::int AS count FROM tracks`;
    expect(after[0]!.count).toBe(before[0]!.count);
    await rm(stray, { force: true });
  });

  it('answers 409 duplicate_track at completion for an opaque re-import of the pre-edit copy', async () => {
    // No digest is declared, so the init-time duplicate check cannot fire. Completion resolves the
    // digest through `findTrackIdByContentHash()`, which consults `track_content_hashes` too, so
    // the superseded bytes still answer the documented SEC-14 duplicate instead of creating a
    // second row or an import job (ARCHITECTURE §6, ADR-0015).
    const before = await h.sql<{ count: number }[]>`SELECT count(*)::int AS count FROM tracks`;
    const files = await h.sql<{ count: number }[]>`
      SELECT count(*)::int AS count FROM tracks WHERE file_path = ${filePath}
    `;
    const bytes = await readFile(fixture('01-test-track.flac'));
    const init = await call<{ uploadId: string; chunkSizeBytes: number }>(
      h.baseUrl,
      'POST',
      '/uploads',
      {
        token,
        headers: { 'idempotency-key': randomUUID() },
        body: { filename: '01-test-track.flac', sizeBytes: bytes.length },
      },
    );
    expect(init.status).toBe(201);
    const { uploadId, chunkSizeBytes } = init.body;
    for (let index = 0; index * chunkSizeBytes < bytes.length; index += 1) {
      const start = index * chunkSizeBytes;
      const end = Math.min(start + chunkSizeBytes, bytes.length) - 1;
      const chunk = bytes.subarray(start, end + 1);
      const put = await call(h.baseUrl, 'PUT', `/uploads/${uploadId}/chunks/${index}`, {
        token,
        rawBody: chunk,
        headers: {
          'content-type': 'application/octet-stream',
          'content-range': `bytes ${start}-${end}/${bytes.length}`,
        },
      });
      expect(put.status).toBe(204);
    }
    const complete = await call<{ error: { code: string; details: { existingTrackId: string } } }>(
      h.baseUrl,
      'POST',
      `/uploads/${uploadId}/complete`,
      { token, headers: { 'idempotency-key': randomUUID() }, body: {} },
    );
    expect(complete.status).toBe(409);
    expect(complete.body.error.code).toBe('duplicate_track');
    expect(complete.body.error.details.existingTrackId).toBe(trackId);

    const after = await h.sql<{ count: number }[]>`SELECT count(*)::int AS count FROM tracks`;
    expect(after[0]!.count).toBe(before[0]!.count);
    const filesAfter = await h.sql<{ count: number }[]>`
      SELECT count(*)::int AS count FROM tracks WHERE file_path = ${filePath}
    `;
    expect(filesAfter[0]!.count).toBe(files[0]!.count);
  });

  it('exposes the new capability and leaves the response additive', async () => {
    const info = await call<{ capabilities: string[] }>(h.baseUrl, 'GET', '/server/info', {
      token,
    });
    expect(info.body.capabilities).toContain('library.patch.tag-writeback');
    const track = (await getTrack()) as Track;
    expect(track.tagWriteStatus).toBe('written');
    expect(track.tagWriteError).toBeNull();
  });

  it('marks a format it cannot tag as unsupported and keeps the index edit', async () => {
    const wavPath = `${h.dataDir}/tone.wav`;
    await writeFile(wavPath, makeWav());
    const uploaded = await uploadFixture(h.baseUrl, token, 'tone.wav', { path: wavPath });
    const rows = await h.sql<{ id: string }[]>`
      SELECT id FROM import_jobs WHERE id = ${uploaded.importId}
    `;
    expect(rows[0]).toBeDefined();
    const wavTracks = await h.sql<{ id: string }[]>`
      SELECT id FROM tracks WHERE sha256 = ${uploaded.sha256}
    `;
    const wavTrackId = wavTracks[0]!.id;

    const patch = await call<TrackPatchResponse>(h.baseUrl, 'PATCH', `/tracks/${wavTrackId}`, {
      token,
      body: { title: 'WAV Edited' },
    });
    expect(patch.status).toBe(200);
    await h.awaitTagWrites();

    const track = await call<TrackPatchResponse>(h.baseUrl, 'GET', `/tracks/${wavTrackId}`, {
      token,
    });
    expect(track.body.title).toBe('WAV Edited');
    expect(track.body.tagWriteStatus).toBe('unsupported');
    expect(track.body.tagWriteError).toBe('unsupported_container');
  });

  it('reports read_only when the directory cannot be written', async () => {
    const directory = dirname(absolutePath);
    await chmod(directory, 0o555);
    try {
      const patch = await call<TrackPatchResponse>(h.baseUrl, 'PATCH', `/tracks/${trackId}`, {
        token,
        body: { title: 'Blocked Edit' },
      });
      expect(patch.status).toBe(200);
      await h.awaitTagWrites();
      const track = await getTrack();
      expect(track.tagWriteStatus).toBe('failed');
      expect(track.tagWriteError).toBe('read_only');
      // The index value is what the user asked for; the file still has the old
      // title, which is exactly what `failed` reports.
      expect(track.title).toBe('Blocked Edit');
      const parsed = await parseFile(absolutePath, { duration: false });
      expect(parsed.common.title).toBe('Edited Title');
    } finally {
      await chmod(directory, 0o755);
    }
  });

  it('does not keep a stale digest after a failed write', async () => {
    const row = await h.sql<{ sha256: string }[]>`
      SELECT sha256 FROM tracks WHERE id = ${trackId}
    `;
    expect(row[0]!.sha256).toBe(editedSha);
  });

  it('keeps the edit when the index is rebuilt from the files', async () => {
    await h.sql`DELETE FROM playlist_items`;
    await h.sql`DELETE FROM tracks`;
    await h.sql`DELETE FROM albums`;
    await h.sql`DELETE FROM artists`;
    const result = await scanLibrary(h.workerCtx);
    expect(result.errors).toEqual([]);
    const titles = await h.sql<{ title: string }[]>`SELECT title FROM tracks ORDER BY title`;
    expect(titles.map((entry) => entry.title)).toContain('Edited Title');
  });

  it('adopts the digest of a write that committed but never recorded it', async () => {
    // Simulate the crash window between rename() and the digest update: the file
    // on disk already has the new bytes, the row still has the old digest, and
    // `tag_write_sha256` says what the write was producing.
    const uploaded = await uploadFixture(h.baseUrl, token, '05-second-track.flac');
    const rows = await h.sql<{ id: string; file_path: string }[]>`
      SELECT id, file_path FROM tracks WHERE sha256 = ${uploaded.sha256}
    `;
    const id = rows[0]!.id;
    const path = `${h.dataDir}/library/${rows[0]!.file_path}`;
    const edited = Buffer.concat([await readFile(path), Buffer.from([0])]);
    // Appending a byte is enough to change the digest without breaking the tag
    // parser for this test: only the hash comparison matters here.
    await writeFile(path, edited);
    const newSha = createHash('sha256').update(edited).digest('hex');
    await h.sql`
      UPDATE tracks
      SET tag_write_status = 'running', tag_write_sha256 = ${newSha},
          tag_write_claimed_at = now() - interval '11 minutes'
      WHERE id = ${id}
    `;

    const reaped = await reapTagWrites(h.workerCtx);
    expect(reaped.adopted).toBe(1);
    const healed = await h.sql<{ sha256: string; tag_write_status: string }[]>`
      SELECT sha256, tag_write_status FROM tracks WHERE id = ${id}
    `;
    expect(healed[0]!.sha256).toBe(newSha);
    expect(healed[0]!.tag_write_status).toBe('written');
    const history = await h.sql<{ sha256: string }[]>`
      SELECT sha256 FROM track_content_hashes WHERE track_id = ${id}
    `;
    expect(history.map((entry) => entry.sha256)).toContain(uploaded.sha256);
  });

  it('refuses a symlinked track terminally and leaves the target untouched', async () => {
    // `stat`/`open` follow a final-component symlink, so the writer used to copy the target into a
    // new file and `rename()` that copy over the link: the audio was duplicated on disk and the
    // link disappeared. `docs/SECURITY.md` makes symlinks unsupported under `data/library`.
    const uploaded = await uploadFixture(h.baseUrl, token, '06-aac-faststart.m4a');
    const rows = await h.sql<{ id: string; file_path: string }[]>`
      SELECT id, file_path FROM tracks WHERE sha256 = ${uploaded.sha256}
    `;
    const id = rows[0]!.id;
    const path = `${h.dataDir}/library/${rows[0]!.file_path}`;
    const bytes = await readFile(path);
    // The link target stays *inside* the library root, so the only rule that can reject this is
    // the writer's own symlink refusal, not the path resolver's escape check.
    const target = `${h.dataDir}/library/link-target.flac`;
    await writeFile(target, bytes);
    await rm(path, { force: true });
    await symlink(target, path);

    const patch = await call<TrackPatchResponse>(h.baseUrl, 'PATCH', `/tracks/${id}`, {
      token,
      body: { title: 'Linked Edit' },
    });
    expect(patch.status).toBe(200);
    await h.awaitTagWrites();

    const track = await call<TrackPatchResponse>(h.baseUrl, 'GET', `/tracks/${id}`, { token });
    expect(track.body.tagWriteStatus).toBe('failed');
    expect(track.body.tagWriteError).toBe('file_missing');
    // The index value is what the user asked for; the file is what `failed` reports.
    expect(track.body.title).toBe('Linked Edit');

    // The link is still a link, the target is byte-identical and nothing was renamed over it.
    expect((await lstat(path)).isSymbolicLink()).toBe(true);
    expect(await readFile(target)).toEqual(bytes);
    expect(
      (await readdir(`${h.dataDir}/library`)).filter((name) => name.endsWith('.tmp')),
    ).toEqual([]);

    // Terminal, not a retry storm: the job settled on the first attempt. `pgboss.job` is created
    // by the first suite that boots pg-boss in this database; a fresh CI container may run this
    // file first, and then there is no queue table and therefore no retry row to find.
    const hasQueueSchema = await h.sql<{ present: boolean }[]>`
      SELECT EXISTS (SELECT 1 FROM information_schema.schemata WHERE schema_name = 'pgboss') AS present
    `;
    const retries = hasQueueSchema[0]?.present
      ? await h.sql<{ count: number }[]>`
          SELECT count(*)::int AS count FROM pgboss.job
          WHERE name = 'tags.write' AND data->>'trackId' = ${id} AND retry_count > 0
        `
      : [{ count: 0 }];
    expect(retries[0]!.count).toBe(0);
    await rm(path, { force: true });
    await rm(target, { force: true });
  });

});

function makeWav(): Buffer {
  const samples = 8000;
  const data = Buffer.alloc(samples * 2);
  for (let index = 0; index < samples; index += 1) {
    data.writeInt16LE(Math.round(Math.sin((index / 8000) * 2 * Math.PI * 330) * 4000), index * 2);
  }
  const header = Buffer.alloc(44);
  header.write('RIFF', 0, 'latin1');
  header.writeUInt32LE(36 + data.length, 4);
  header.write('WAVEfmt ', 8, 'latin1');
  header.writeUInt32LE(16, 16);
  header.writeUInt16LE(1, 20);
  header.writeUInt16LE(1, 22);
  header.writeUInt32LE(8000, 24);
  header.writeUInt32LE(8000 * 2, 28);
  header.writeUInt16LE(2, 32);
  header.writeUInt16LE(16, 34);
  header.write('data', 36, 'latin1');
  header.writeUInt32LE(data.length, 40);
  return Buffer.concat([header, data]);
}
