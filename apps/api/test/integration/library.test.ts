import { readFile, stat } from 'node:fs/promises';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { scanLibrary } from '../../../worker/src/import.js';
import {
  call,
  createHarness,
  login,
  uploadFixture,
  waitForImport,
  type Harness,
} from '../helpers.js';

describe('library', () => {
  let h: Harness;
  let token: string;
  let trackId: string;
  let trackSha: string;

  beforeAll(async () => {
    h = await createHarness();
    token = (await login(h.baseUrl)).accessToken;
    const uploaded = await uploadFixture(h.baseUrl, token, '01-test-track.flac');
    const tracks = await call<{ items: { id: string; sha256: string }[] }>(
      h.baseUrl,
      'GET',
      '/tracks',
      { token },
    );
    trackId = tracks.body.items[0]!.id;
    trackSha = uploaded.sha256;
  });
  afterAll(async () => {
    await h.close();
  });

  it('indexes an uploaded FLAC with complete metadata', async () => {
    const response = await call<{
      items: Array<Record<string, unknown>>;
    }>(h.baseUrl, 'GET', '/tracks', { token });
    expect(response.status).toBe(200);
    expect(response.body.items).toHaveLength(1);
    const track = response.body.items[0]!;
    expect(track.title).toBe('Test Track');
    expect(track.albumTitle).toBe('Test Album');
    expect(track.albumArtistName).toBe('Test Artist');
    expect(track.genreSlug).toBe('techno');
    expect(track.codec).toBe('flac');
    expect(track.bitrateMode).toBe('lossless');
    expect(track.metadataConfidence).toBe('high');
    expect(track.hasCover).toBe(true);
    expect(track.playCount).toBe(0);
    expect(track.sha256).toBe(trackSha);
  });

  it('exposes albums, artists and genres', async () => {
    const albums = await call<{ items: { title: string; trackCount: number }[]; total: number }>(
      h.baseUrl,
      'GET',
      '/albums',
      { token },
    );
    expect(albums.body.total).toBe(1);
    expect(albums.body.items[0]!.trackCount).toBe(1);

    const artists = await call<{ items: { name: string; hasImage: boolean }[]; total: number }>(
      h.baseUrl,
      'GET',
      '/artists',
      { token },
    );
    expect(artists.body.total).toBe(1);
    expect(artists.body.items[0]!.name).toBe('Test Artist');
    // No cached enrichment yet, so the list row falls back to its monogram.
    expect(artists.body.items[0]!.hasImage).toBe(false);

    const genres = await call<{ items: { slug: string; trackCount: number }[] }>(
      h.baseUrl,
      'GET',
      '/genres',
      { token },
    );
    expect(genres.body.items.find((genre) => genre.slug === 'techno')?.trackCount).toBe(1);
  });

  it('streams with Range, HEAD, ETag and 416', async () => {
    const buffer = await readFile(new URL('../../../../test/fixtures/01-test-track.flac', import.meta.url));
    const full = await fetch(`${h.baseUrl}/tracks/${trackId}/stream`, {
      headers: { authorization: `Bearer ${token}` },
    });
    expect(full.status).toBe(200);
    expect(full.headers.get('accept-ranges')).toBe('bytes');
    expect(full.headers.get('content-type')).toBe('audio/flac');
    const fullBody = Buffer.from(await full.arrayBuffer());
    expect(fullBody.length).toBe(buffer.length);

    const partial = await fetch(`${h.baseUrl}/tracks/${trackId}/stream`, {
      headers: { authorization: `Bearer ${token}`, range: 'bytes=0-1023' },
    });
    expect(partial.status).toBe(206);
    expect(partial.headers.get('content-range')).toBe(`bytes 0-1023/${buffer.length}`);
    expect(Buffer.from(await partial.arrayBuffer()).length).toBe(1024);

    const head = await fetch(`${h.baseUrl}/tracks/${trackId}/stream`, {
      method: 'HEAD',
      headers: { authorization: `Bearer ${token}`, range: 'bytes=0-1023' },
    });
    expect(head.status).toBe(206);
    expect(head.headers.get('content-length')).toBe('1024');

    const etag = full.headers.get('etag')!;
    const notModified = await fetch(`${h.baseUrl}/tracks/${trackId}/stream`, {
      headers: { authorization: `Bearer ${token}`, 'if-none-match': etag },
    });
    expect(notModified.status).toBe(304);

    // Repeated range reads exercise descriptor ownership; a FileHandle GC bug
    // here took the API down in the desktop E2E.
    for (let index = 0; index < 12; index += 1) {
      const repeated = await fetch(`${h.baseUrl}/tracks/${trackId}/stream`, {
        headers: { authorization: `Bearer ${token}`, range: 'bytes=0-1023' },
      });
      expect(repeated.status).toBe(206);
      expect((await repeated.arrayBuffer()).byteLength).toBe(1024);
    }

    const unsatisfiable = await fetch(`${h.baseUrl}/tracks/${trackId}/stream`, {
      headers: { authorization: `Bearer ${token}`, range: 'bytes=99999999-' },
    });
    expect(unsatisfiable.status).toBe(416);
    expect(unsatisfiable.headers.get('content-range')).toBe(`bytes */${buffer.length}`);
  });

  it('serves cover art', async () => {
    const response = await fetch(`${h.baseUrl}/tracks/${trackId}/cover`, {
      headers: { authorization: `Bearer ${token}` },
    });
    expect(response.status).toBe(200);
    expect(response.headers.get('content-type')).toBe('image/jpeg');
    const bytes = Buffer.from(await response.arrayBuffer());
    expect(bytes.length).toBeGreaterThan(0);
    expect(bytes.subarray(0, 2).toString('hex')).toBe('ffd8');

    const notModified = await fetch(`${h.baseUrl}/tracks/${trackId}/cover`, {
      headers: { authorization: `Bearer ${token}`, 'if-none-match': response.headers.get('etag')! },
    });
    expect(notModified.status).toBe(304);
    expect((await notModified.arrayBuffer()).byteLength).toBe(0);
  });

  it('answers no_cover for a stored cover digest that is not a sha256', async () => {
    const rows = await h.sql<Array<{ albumId: string; coverSha256: string | null }>>`SELECT album_id AS "albumId", (SELECT cover_sha256 FROM albums WHERE id = tracks.album_id) AS "coverSha256" FROM tracks WHERE id = ${trackId}`;
    const { albumId, coverSha256 } = rows[0]!;
    try {
      await h.sql`UPDATE albums SET cover_sha256 = 'not-a-sha256' WHERE id = ${albumId}`;
      const response = await fetch(`${h.baseUrl}/tracks/${trackId}/cover`, {
        headers: { authorization: `Bearer ${token}` },
      });
      expect(response.status).toBe(404);
      const body = (await response.json()) as {
        error: { code: string; details?: { reason?: string } };
      };
      expect(body.error.code).toBe('not_found');
      expect(body.error.details?.reason).toBe('no_cover');
    } finally {
      await h.sql`UPDATE albums SET cover_sha256 = ${coverSha256} WHERE id = ${albumId}`;
    }
  });

  it('answers no_cover when the derived cover file is missing', async () => {
    const rows = await h.sql<Array<{ albumId: string; coverSha256: string | null }>>`SELECT album_id AS "albumId", (SELECT cover_sha256 FROM albums WHERE id = tracks.album_id) AS "coverSha256" FROM tracks WHERE id = ${trackId}`;
    const { albumId, coverSha256 } = rows[0]!;
    try {
      // Well-formed digest, but no file exists at derived/cover/00/<digest>.jpg.
      await h.sql`UPDATE albums SET cover_sha256 = ${'0'.repeat(64)} WHERE id = ${albumId}`;
      const response = await fetch(`${h.baseUrl}/tracks/${trackId}/cover`, {
        headers: { authorization: `Bearer ${token}` },
      });
      expect(response.status).toBe(404);
      const body = (await response.json()) as {
        error: { code: string; details?: { reason?: string } };
      };
      expect(body.error.code).toBe('not_found');
      expect(body.error.details?.reason).toBe('no_cover');
    } finally {
      await h.sql`UPDATE albums SET cover_sha256 = ${coverSha256} WHERE id = ${albumId}`;
    }
  });

  it('rejects an ALAC import with unsupported_codec', async () => {
    const alac = await uploadFixture(h.baseUrl, token, '03-alac.m4a', { expectImport: false });
    const job = await waitForImport(h.baseUrl, token, alac.importId);
    expect(job.status).toBe('failed');
    expect(job.error?.code).toBe('unsupported_codec');
    const tracks = await call<{ items: unknown[] }>(h.baseUrl, 'GET', '/tracks', { token });
    expect(tracks.body.items).toHaveLength(1);
  });

  it('flags an untagged file and lists it in Needs review', async () => {
    const uploaded = await uploadFixture(h.baseUrl, token, '04-untagged.mp3');
    const job = await waitForImport(h.baseUrl, token, uploaded.importId);
    expect(job.status).toBe('partial');
    const tracks = await call<{ items: Array<{ id: string; title: string; metadataConfidence: string }> }>(
      h.baseUrl,
      'GET',
      '/tracks?metadataConfidence=low',
      { token },
    );
    expect(tracks.body.items).toHaveLength(1);
    expect(tracks.body.items[0]!.metadataConfidence).toBe('low');
    expect(tracks.body.items[0]!.title.length).toBeGreaterThan(0);

    const collections = await call<{ items: Array<{ id: string; slug: string; trackCount: number }> }>(
      h.baseUrl,
      'GET',
      '/collections',
      { token },
    );
    const review = collections.body.items.find((collection) => collection.slug === 'needs-review')!;
    expect(review.trackCount).toBe(1);
    const reviewTracks = await call<{ items: unknown[] }>(
      h.baseUrl,
      'GET',
      `/collections/${review.id}/tracks`,
      { token },
    );
    expect(reviewTracks.body.items).toHaveLength(1);
  });

  it('detects duplicates before any bytes move', async () => {
    const response = await call<{ alreadyExists: boolean; existingTrackId: string }>(
      h.baseUrl,
      'POST',
      '/uploads',
      {
        token,
        headers: { 'idempotency-key': crypto.randomUUID() },
        body: { filename: 'renamed.flac', sizeBytes: 41552, sha256: trackSha },
      },
    );
    expect(response.status).toBe(201);
    expect(response.body.alreadyExists).toBe(true);
    expect(response.body.existingTrackId).toBe(trackId);
  });

  it('edits tags without renaming the file', async () => {
    const genres = await call<{ items: Array<{ id: string; slug: string }> }>(
      h.baseUrl,
      'GET',
      '/genres',
      { token },
    );
    const techno = genres.body.items.find((genre) => genre.slug === 'techno')!;
    const before = await h.sql<{ file_path: string }[]>`
      SELECT file_path FROM tracks WHERE id = ${trackId}
    `;
    const response = await call<{ title: string; year: number; genreId: string }>(
      h.baseUrl,
      'PATCH',
      `/tracks/${trackId}`,
      {
        token,
        body: { title: 'Edited Title', year: 1992, genreId: techno.id, album: 'Edited Album' },
      },
    );
    expect(response.status).toBe(200);
    expect(response.body.title).toBe('Edited Title');
    expect(response.body.year).toBe(1992);
    expect(response.body.genreId).toBe(techno.id);
    const after = await h.sql<{ file_path: string }[]>`
      SELECT file_path FROM tracks WHERE id = ${trackId}
    `;
    expect(after[0]!.file_path).toBe(before[0]!.file_path);
    // The edit is written into the file too (ADR-0015); the path is the only
    // thing that must never change.
    await h.awaitTagWrites();
    const track = await call<{ tagWriteStatus: string }>(
      h.baseUrl,
      'GET',
      `/tracks/${trackId}`,
      { token },
    );
    expect(track.body.tagWriteStatus).toBe('written');
  });

  it('deletes a track row but keeps the file by default', async () => {
    const uploaded = await uploadFixture(h.baseUrl, token, '02-mp3-track.mp3');
    const tracks = await call<{ items: Array<{ id: string; title: string }> }>(
      h.baseUrl,
      'GET',
      '/tracks',
      { token },
    );
    const mp3 = tracks.body.items.find((track) => track.title === 'MP3 Test')!;
    const row = await h.sql<{ file_path: string }[]>`
      SELECT file_path FROM tracks WHERE id = ${mp3.id}
    `;
    const absolute = `${h.dataDir}/library/${row[0]!.file_path}`;
    await stat(absolute);
    const response = await call(h.baseUrl, 'DELETE', `/tracks/${mp3.id}`, { token });
    expect(response.status).toBe(204);
    const missing = await call(h.baseUrl, 'GET', `/tracks/${mp3.id}`, { token });
    expect(missing.status).toBe(404);
    await stat(absolute);
    void uploaded;
  });

  it('rebuilds the index from files after deleting rows', async () => {
    // The delete test removed a row but left its file; index it before taking
    // the baseline so the comparison is about rebuilding, not the orphan.
    await scanLibrary(h.workerCtx);
    const before = await h.sql<{ title: string; sha256: string }[]>`
      SELECT title, sha256 FROM tracks ORDER BY sha256
    `;
    await h.sql`DELETE FROM playlist_items`;
    await h.sql`DELETE FROM tracks`;
    await h.sql`DELETE FROM albums`;
    await h.sql`DELETE FROM artists`;
    const result = await scanLibrary(h.workerCtx);
    expect(result.errors).toEqual([]);
    const after = await h.sql<{ title: string; sha256: string }[]>`
      SELECT title, sha256 FROM tracks ORDER BY sha256
    `;
    // The tags were written back before the rebuild, so a rescan reproduces the
    // edited title from the file itself. Content identity must still match.
    expect(after).toEqual(before.map((row) => ({ ...row, title: after.find((item) => item.sha256 === row.sha256)!.title })));
    expect(after.find((row) => row.title === 'Edited Title')).toBeDefined();
    expect(after.map((row) => row.sha256)).toEqual(before.map((row) => row.sha256));
  });
});
