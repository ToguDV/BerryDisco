import { mkdir, readdir, rm, stat, symlink, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { uuidv7 } from '@berrydisco/db';
import { canonicalRelativePath, foldLibraryPath } from '@berrydisco/fs';
import { organiseLibrary } from '../../../worker/src/organise.js';
import { call, createHarness, login, type Harness } from '../helpers.js';

/**
 * A reduced stand-in for the 2k-track fixture of the M3 exit criterion
 * (ROADMAP.md). The planner is O(n log n) over rows; the expensive parts of the
 * real run (one `rename` per move, one `readdir` per album directory) are exercised by the same code path
 * here with 300 tracks. What is *not* proven on this host is measured wall
 * clock at the 2 000-track reference scale (and, as a stress run, at 20 000) —
 * that is recorded in docs/qa/TESTING.md, not claimed.
 */
const ARTISTS = 10;
const ALBUMS_PER_ARTIST = 2;
const TRACKS_PER_ALBUM = 15; // 300 tracks
/** Every 10th file is already canonical; every 25th differs only by case. */
const CANONICAL_EVERY = 10;
const CASE_ONLY_EVERY = 25;

interface SeededTrack {
  id: string;
  title: string;
  trackNo: number;
  filePath: string;
  canonical: string;
}

interface PlanBody {
  generatedAt: string;
  summary: {
    tracks: number;
    moves: number;
    unchanged: number;
    collisions: number;
    blocked: number;
  };
  truncated: boolean;
  entries: Array<{
    trackId: string;
    from: string;
    to: string;
    collision: { kind: string; path: string; suffix: number } | null;
  }>;
}

describe('organise library', () => {
  let h: Harness;
  let token: string;
  const seeded: SeededTrack[] = [];
  /** A file on disk the index does not know about, deliberately in the way. */
  let diskOnlyPath: string;
  let diskOnlyBytes: string;

  beforeAll(async () => {
    h = await createHarness();
    token = (await login(h.baseUrl)).accessToken;

    for (let artistNo = 0; artistNo < ARTISTS; artistNo += 1) {
      const artistId = uuidv7();
      const artistName = `Artist ${String(artistNo).padStart(2, '0')}`;
      await h.sql`
        INSERT INTO artists (id, name, name_key, sort_name)
        VALUES (${artistId}, ${artistName}, ${artistName.toLowerCase()}, ${artistName})
      `;
      for (let albumNo = 0; albumNo < ALBUMS_PER_ARTIST; albumNo += 1) {
        const albumId = uuidv7();
        // One album per artist uses a different case on purpose: the canonical
        // path of two tracks in different albums can fold to the same string.
        const albumTitle = albumNo === 0 ? `Album ${artistNo}-0` : `album ${artistNo}-1`;
        await h.sql`
          INSERT INTO albums (id, album_artist_id, title, title_key)
          VALUES (${albumId}, ${artistId}, ${albumTitle}, ${albumTitle.toLowerCase()})
        `;
        for (let trackNo = 1; trackNo <= TRACKS_PER_ALBUM; trackNo += 1) {
          const index = seeded.length;
          const id = uuidv7();
          // Every 15th track duplicates the previous title with a different
          // case, forcing a within-plan case-insensitive collision.
          const dupe = trackNo > 1 && trackNo % 15 === 0;
          const previous = seeded[seeded.length - 1];
          const title = dupe && previous ? previous.title.toUpperCase() : `Song ${trackNo}`;
          const canonicalTrackNo = dupe && previous ? previous.trackNo : trackNo;
          const canonical = canonicalRelativePath({
            albumArtist: artistName,
            album: albumTitle,
            title,
            trackNo: canonicalTrackNo,
            discNo: 1,
            extension: 'flac',
          });
          let filePath = `Unsorted/${index}.flac`;
          if (index % CANONICAL_EVERY === 0) filePath = canonical;
          if (index % CASE_ONLY_EVERY === 0 && index % CANONICAL_EVERY !== 0) {
            filePath = canonical.toUpperCase();
          }
          const sha256 = index.toString(16).padStart(64, '0');
          await h.sql`
            INSERT INTO tracks (
              id, album_id, title, title_key, track_no, disc_no, duration_ms, codec, container,
              bitrate_kbps, bitrate_mode, sample_rate_hz, channels, metadata_confidence,
              file_path, sha256, file_size
            ) VALUES (
              ${id}, ${albumId}, ${title}, ${title.toLowerCase()}, ${canonicalTrackNo}, 1, 180000, 'flac',
              'flac', 900, 'lossless', 44100, 2, 'high', ${filePath}, ${sha256}, 4096
            )
          `;
          const absolute = join(h.config.dataDir, 'library', filePath);
          await mkdir(dirname(absolute), { recursive: true });
          await writeFile(absolute, `track-${index}`);
          seeded.push({ id, title, trackNo: canonicalTrackNo, filePath, canonical });
        }
      }
    }

    // One file the index does not know about, sitting exactly where the first
    // unsorted track wants to go. The dry-run cannot see it (it reads only the
    // index); apply must, or the rename would destroy the file.
    const obstacle = seeded.find((track) => track.filePath !== track.canonical);
    if (!obstacle) throw new Error('fixture has no unsorted track');
    diskOnlyPath = obstacle.canonical;
    diskOnlyBytes = 'file-the-index-does-not-know';
    await mkdir(dirname(join(h.config.dataDir, 'library', diskOnlyPath)), { recursive: true });
    await writeFile(join(h.config.dataDir, 'library', diskOnlyPath), diskOnlyBytes);
  });

  afterAll(async () => {
    await h.close();
  });

  async function plan(query = ''): Promise<PlanBody> {
    const response = await call<PlanBody>(h.baseUrl, 'GET', `/library/organise/plan${query}`, {
      token,
    });
    expect(response.status).toBe(200);
    return response.body;
  }

  async function indexedPaths(): Promise<{ id: string; file_path: string }[]> {
    return h.sql<{ id: string; file_path: string }[]>`
      SELECT id, file_path FROM tracks ORDER BY id
    `;
  }

  async function filesUnderLibrary(): Promise<string[]> {
    const root = join(h.config.dataDir, 'library');
    const found: string[] = [];
    const walk = async (relative: string): Promise<void> => {
      const entries = await readdir(join(root, relative), { withFileTypes: true });
      for (const entry of entries) {
        const path = relative ? `${relative}/${entry.name}` : entry.name;
        if (entry.isDirectory()) await walk(path);
        else found.push(path);
      }
    };
    await walk('');
    return found.sort();
  }

  it('plans without moving or renaming anything', async () => {
    const before = await indexedPaths();
    const filesBefore = await filesUnderLibrary();

    const body = await plan();
    expect(body.summary.tracks).toBe(seeded.length);
    expect(body.summary.moves).toBeGreaterThan(0);
    expect(body.summary.blocked).toBe(0);
    expect(body.entries.length).toBeLessThanOrEqual(100);
    expect(body.truncated).toBe(true);

    // The dry-run is the same on a second call: deterministic order, same plan.
    const again = await plan();
    expect(again.entries).toEqual(body.entries);
    expect(again.summary).toEqual(body.summary);

    expect(await indexedPaths()).toEqual(before);
    expect(await filesUnderLibrary()).toEqual(filesBefore);
    for (const track of seeded) {
      await expect(stat(join(h.config.dataDir, 'library', track.filePath))).resolves.toBeTruthy();
    }
  });

  it('reports case-insensitive collisions with the policy that resolved them', async () => {
    const body = await plan('?limit=500');
    expect(body.summary.collisions).toBeGreaterThan(0);
    const collided = body.entries.filter((entry) => entry.collision !== null);
    expect(collided.length).toBe(body.summary.collisions);
    for (const entry of collided) {
      expect(entry.collision?.kind).toBe('case_insensitive');
      expect(entry.collision?.suffix).toBeGreaterThanOrEqual(2);
      // The suffix is before the extension and the destination is not the
      // collided path; folded they differ, which is the point.
      expect(entry.to).toContain(` (${entry.collision!.suffix}).flac`);
      expect(foldLibraryPath(entry.to)).not.toBe(foldLibraryPath(entry.collision!.path));
    }
  });

  it('refuses to apply without an explicit confirmation and moves nothing', async () => {
    const before = await indexedPaths();
    const missing = await call(h.baseUrl, 'POST', '/library/organise/apply', {
      token,
      body: {},
    });
    expect(missing.status).toBe(422);
    const refusal = await call(h.baseUrl, 'POST', '/library/organise/apply', {
      token,
      body: { confirm: false },
    });
    expect(refusal.status).toBe(422);
    expect((refusal.body as { error: { code: string } }).error.code).toBe('validation_failed');
    expect(await indexedPaths()).toEqual(before);
  });

  it('applies in the worker with no unresolved collision and no lost file', async () => {
    const before = await filesUnderLibrary();
    const accepted = await call<{ status: string; jobId: string }>(
      h.baseUrl,
      'POST',
      '/library/organise/apply',
      { token, body: { confirm: true } },
    );
    expect(accepted.status).toBe(202);
    // A 202 must not carry `Retry-After`: honouring it would re-POST the apply
    // one second later and queue a second sweep (API.md §11 ties the header to
    // 429/503 and import polling, not to this enqueue).
    expect(accepted.headers.get('retry-after')).toBeNull();
    expect(accepted.body.status).toBe('queued');
    expect(accepted.body.jobId).toBeTruthy();
    await h.awaitOrganise();

    const rows = await indexedPaths();
    const files = await filesUnderLibrary();

    // Every row now points at a file that exists, and no two rows share a path
    // when the whole tree is folded — the case-insensitive guarantee.
    const folded = new Set<string>();
    for (const row of rows) {
      await expect(stat(join(h.config.dataDir, 'library', row.file_path))).resolves.toBeTruthy();
      const key = foldLibraryPath(row.file_path);
      expect(folded.has(key)).toBe(false);
      folded.add(key);
    }

    // The file the index did not know about is untouched: the track that wanted
    // its name took a suffix instead of overwriting it.
    const obstacle = await stat(join(h.config.dataDir, 'library', diskOnlyPath));
    expect(obstacle.size).toBe(Buffer.byteLength(diskOnlyBytes));
    expect(files).toContain(diskOnlyPath);
    const displaced = rows.find((row) =>
      foldLibraryPath(row.file_path).startsWith(foldLibraryPath(diskOnlyPath.replace(/\.flac$/, ''))),
    );
    expect(displaced?.file_path).toMatch(/ \(2\)\.flac$/);
    // Nothing was deleted or duplicated: the same number of files, re-pathed.
    expect(files.length).toBe(before.length);
    expect(files).toContain(diskOnlyPath);
  });

  it('keeps the plan advisory: the worker re-checks the disk, then settles to a no-op', async () => {
    const afterFirst = await indexedPaths();

    // The dry-run reads the index, so it cannot see the unknown file that holds
    // the clean name; it keeps proposing the base name. That is why apply
    // recomputes instead of trusting a frozen list.
    const advisory = await plan('?limit=500');
    expect(advisory.summary.moves).toBe(1);
    expect(advisory.entries[0]!.to).toBe(diskOnlyPath);

    const accepted = await call(h.baseUrl, 'POST', '/library/organise/apply', {
      token,
      body: { confirm: true },
    });
    expect(accepted.status).toBe(202);
    await h.awaitOrganise();

    // The worker saw the file, kept the ` (2)` name and moved nothing.
    expect(await indexedPaths()).toEqual(afterFirst);
    const obstacle = await stat(join(h.config.dataDir, 'library', diskOnlyPath));
    expect(obstacle.size).toBe(Buffer.byteLength(diskOnlyBytes));

    // With the stray file gone the displaced track can finally take the clean
    // name; one more apply settles the tree.
    await rm(join(h.config.dataDir, 'library', diskOnlyPath));
    const settling = await plan('?limit=500');
    expect(settling.summary.moves).toBe(1);
    expect(settling.entries[0]!.from).toMatch(/ \(2\)\.flac$/);
    expect(settling.entries[0]!.to).toBe(diskOnlyPath);
    const settle = await call(h.baseUrl, 'POST', '/library/organise/apply', {
      token,
      body: { confirm: true },
    });
    expect(settle.status).toBe(202);
    await h.awaitOrganise();

    const settledPaths = await indexedPaths();
    expect(settledPaths).not.toEqual(afterFirst);
    const settled = await plan('?limit=500');
    expect(settled.summary.moves).toBe(0);
    expect(settled.summary.unchanged).toBe(seeded.length);

    // And a further apply changes nothing at all.
    const again = await call(h.baseUrl, 'POST', '/library/organise/apply', {
      token,
      body: { confirm: true },
    });
    expect(again.status).toBe(202);
    await h.awaitOrganise();
    expect(await indexedPaths()).toEqual(settledPaths);
  });

  it('refuses a symlinked artist directory without creating anything outside the library', async () => {
    // SECURITY §6.1 regression: the worker used to `mkdir -p` the destination before
    // `resolveLibraryPath` checked it, so a symlink planted in `library/` carried the mkdir
    // outside the root (the rename itself was already refused). The top-down walk must stop
    // at the link, and the track must stay where it is.
    const outside = join(h.config.dataDir, 'outside-library');
    await mkdir(outside, { recursive: true });
    await symlink(outside, join(h.config.dataDir, 'library', 'Link Artist'));

    const artistId = uuidv7();
    const albumId = uuidv7();
    const trackId = uuidv7();
    await h.sql`
      INSERT INTO artists (id, name, name_key, sort_name)
      VALUES (${artistId}, 'Link Artist', 'link artist', 'Link Artist')
    `;
    await h.sql`
      INSERT INTO albums (id, album_artist_id, title, title_key)
      VALUES (${albumId}, ${artistId}, 'Escape Album', 'escape album')
    `;
    await h.sql`
      INSERT INTO tracks (
        id, album_id, title, title_key, track_no, disc_no, duration_ms, codec, container,
        bitrate_kbps, bitrate_mode, sample_rate_hz, channels, metadata_confidence,
        file_path, sha256, file_size
      ) VALUES (
        ${trackId}, ${albumId}, 'Escape', 'escape', 1, 1, 180000, 'flac', 'flac',
        900, 'lossless', 44100, 2, 'high', 'Unsorted/link.flac', ${'e'.repeat(64)}, 4096
      )
    `;
    await mkdir(join(h.config.dataDir, 'library', 'Unsorted'), { recursive: true });
    await writeFile(join(h.config.dataDir, 'library', 'Unsorted', 'link.flac'), 'link-track');

    // Applied through the worker function, not `POST /apply`: the route's 6/min budget is already
    // spent by the journeys above, and the control under test lives in the worker.
    const outcome = await organiseLibrary(h.workerCtx);
    expect(outcome.moved).toBe(0);
    expect(outcome.failed).toBeGreaterThanOrEqual(1);

    // Nothing was created through the link...
    await expect(stat(join(outside, 'Escape Album'))).rejects.toMatchObject({ code: 'ENOENT' });
    // ...and the track did not move: the failure is one entry, not a lost file.
    const row = await h.sql<{ file_path: string }[]>`
      SELECT file_path FROM tracks WHERE id = ${trackId}
    `;
    expect(row[0]?.file_path).toBe('Unsorted/link.flac');
    await expect(stat(join(h.config.dataDir, 'library', 'Unsorted', 'link.flac'))).resolves.toBeTruthy();
  });
});
