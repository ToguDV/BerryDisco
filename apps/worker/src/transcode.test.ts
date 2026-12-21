/**
 * `media.derivative` (ADR-0021): the job produces the documented cache path from a real fixture
 * with the real ffmpeg, a second run is a cache hit that spawns nothing, eviction is the
 * configured cap, and a failed encode leaves no half-written derivative behind.
 *
 * The fixtures are synthetic tones under 40 KB (`test/fixtures/README.md`); no copyrighted audio.
 * The ffmpeg runner is injected on top of the real binary so the assertions can count invocations
 * without reading worker output.
 */
import { chmod, mkdir, mkdtemp, readFile, readdir, rm, stat, utimes, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { uuidv7, type Sql } from '@berrydisco/db';
import { derivativeProfileFor, sha256File } from '@berrydisco/fs';
import {
  makeTestConfig,
  openTestDatabase,
  resetDatabase,
  fixture,
} from '@berrydisco/test-utils';
import type { WorkerContext } from './import.js';
import { runGc } from './gc.js';
import {
  createFfmpegRunner,
  ffmpegArgs,
  runDerivativeJob,
  TRANSCODE_TIMEOUT_MS,
  type FfmpegRunner,
} from './transcode.js';
import { DERIVATIVE_TEMP_PREFIX } from './transcode-cache.js';

interface CapturedLine {
  level: 'info' | 'warn';
  obj: object;
  msg: string;
}

let sql: Sql;
let dataDir: string;
let cleanupDataDir: () => Promise<void>;
let baseConfig: WorkerContext['config'];
let captured: CapturedLine[];
let ffmpegRuns: number;
let realFfmpeg: FfmpegRunner;

function capturingLogger(): WorkerContext['logger'] {
  return {
    info: (obj, msg) => captured.push({ level: 'info', obj, msg: msg ?? '' }),
    warn: (obj, msg) => captured.push({ level: 'warn', obj, msg: msg ?? '' }),
    error: (obj, msg) => captured.push({ level: 'warn', obj, msg: msg ?? '' }),
  };
}

function context(config: WorkerContext['config'] = baseConfig): WorkerContext {
  return {
    sql,
    config,
    libraryRoot: join(dataDir, 'library'),
    derivedRoot: join(dataDir, 'derived'),
    inboxRoot: join(dataDir, 'inbox'),
    logger: capturingLogger(),
  };
}

const countingFfmpeg: FfmpegRunner = async (args) => {
  ffmpegRuns += 1;
  await realFfmpeg(args);
};

interface SeededTrack {
  trackId: string;
  sha256: string;
  derivedPath: string;
}

/** Copies a fixture into the library and indexes it with the codec the caller claims. */
async function seedTrack(
  codec: string,
  container: string,
  fixtureName: string,
  libraryRelative: string,
): Promise<SeededTrack> {
  const source = join(dataDir, 'library', ...libraryRelative.split('/'));
  await mkdir(dirname(source), { recursive: true });
  const bytes = await readFile(fixture(fixtureName));
  await writeFile(source, bytes);
  const sha256 = await sha256File(source);

  const artistId = uuidv7();
  const albumId = uuidv7();
  const trackId = uuidv7();
  const suffix = trackId.slice(-8);
  await sql`
    INSERT INTO artists (id, name, name_key, sort_name)
    VALUES (${artistId}, ${`Cache Artist ${suffix}`}, ${`cache artist ${suffix}`}, 'Cache Artist')
  `;
  await sql`
    INSERT INTO albums (id, album_artist_id, title, title_key)
    VALUES (${albumId}, ${artistId}, ${`Cache Album ${suffix}`}, ${`cache album ${suffix}`})
  `;
  await sql`
    INSERT INTO tracks (
      id, album_id, title, title_key, codec, container, bitrate_mode,
      metadata_confidence, file_path, sha256, file_size
    )
    VALUES (
      ${trackId}, ${albumId}, ${`Cache Track ${suffix}`}, ${`cache track ${suffix}`},
      ${codec}, ${container}, 'lossy', 'high', ${libraryRelative}, ${sha256}, ${bytes.length}
    )
  `;
  return {
    trackId,
    sha256,
    derivedPath: join(dataDir, 'derived', 'transcode', sha256, 'aac-160.m4a'),
  };
}

beforeAll(async () => {
  const testConfig = await makeTestConfig({ TRANSCODE_ENABLED: true });
  cleanupDataDir = testConfig.cleanup;
  dataDir = testConfig.dataDir;
  baseConfig = testConfig.config;
  sql = await openTestDatabase();
  realFfmpeg = createFfmpegRunner({
    binary: baseConfig.ffmpegPath,
    timeoutMs: TRANSCODE_TIMEOUT_MS,
  });
});

afterAll(async () => {
  await sql.end({ timeout: 5 });
  await cleanupDataDir();
});

beforeEach(async () => {
  await resetDatabase(sql);
  captured = [];
  ffmpegRuns = 0;
  await rm(join(dataDir, 'library'), { recursive: true, force: true });
  await rm(join(dataDir, 'derived'), { recursive: true, force: true });
  await mkdir(join(dataDir, 'library'), { recursive: true });
  await mkdir(join(dataDir, 'derived'), { recursive: true });
});

describe('ffmpeg invocation (SECURITY §6.5)', () => {
  const profile = { ...derivativeProfileFor('wma')! };
  const source = '/data/library/Artist/Album/01 Track.wma';
  const target = '/data/derived/transcode/abc/.part-1';
  const args = ffmpegArgs(source, target, profile, {
    threads: 1,
    inputFormat: 'asf',
    maxDurationSec: 14_400,
  });

  it('fixes the prefix, the input demuxer and the protocol whitelist', () => {
    expect(args.slice(0, 9)).toEqual([
      '-nostdin',
      '-hide_banner',
      '-loglevel',
      'error',
      '-nostats',
      '-protocol_whitelist',
      'file',
      '-f',
      'asf',
    ]);
    expect(args[args.indexOf('-i') + 1]).toBe(source);
    expect(args).not.toContain('-i\u0000');
  });

  it('caps the duration, pins the threads and names the output muxer', () => {
    expect(args).toContain('-t');
    expect(args[args.indexOf('-t') + 1]).toBe('14400');
    expect(args[args.indexOf('-threads') + 1]).toBe('1');
    expect(args[args.indexOf('-f', args.indexOf('-i')) + 1]).toBe('mp4');
    expect(args.at(-1)).toBe(target);
  });

  it('never runs the configured binary through a shell', async () => {
    const runner = createFfmpegRunner({ binary: '/nonexistent/ffmpeg-for-test', timeoutMs: 1_000 });
    await expect(runner(['-version'])).rejects.toThrow(/ENOENT/);
  });

  it.skipIf(process.platform === 'win32')('keeps the absolute input path out of the failure it reports', async () => {
    // SECURITY invariant 3: ffmpeg names the input file in its own errors, and this message
    // reaches the worker log and the job's failure record.
    const dir = await mkdtemp(join(tmpdir(), 'berrydisco-transcode-'));
    const binary = join(dir, 'fake-ffmpeg');
    await writeFile(
      binary,
      [
        '#!/bin/sh',
        'prev=""',
        'for a in "$@"; do',
        '  if [ "$prev" = "-i" ]; then echo "[asf @ 0x1] Error opening input file $a" >&2; fi',
        '  prev="$a"',
        'done',
        'exit 1',
        '',
      ].join('\n'),
      'utf8',
    );
    await chmod(binary, 0o755);
    try {
      const source = join(dir, '..', 'library-private', '01 Track.wma');
      const message = await createFfmpegRunner({ binary, timeoutMs: 5_000 })(['-f', 'asf', '-i', source])
        .catch((error: Error) => error.message);
      expect(message).toContain('01 Track.wma');
      expect(message).not.toContain('library-private');
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });
});

describe('runDerivativeJob', () => {
  it('produces transcode/{sha256}/aac-160.m4a from an ALAC fixture with ffmpeg', async () => {
    const track = await seedTrack('alac', 'mp4', '03-alac.m4a', 'Cache Artist/Cache Album/01 Cache.m4a');
    const outcome = await runDerivativeJob(
      context(),
      { trackId: track.trackId, profile: 'aac-160' },
      { runFfmpeg: countingFfmpeg },
    );

    expect(outcome).toMatchObject({
      status: 'produced',
      profile: 'aac-160',
      relativePath: `transcode/${track.sha256}/aac-160.m4a`,
      evicted: 0,
    });
    expect(ffmpegRuns).toBe(1);
    const info = await stat(track.derivedPath);
    expect(info.size).toBe(outcome.bytes);
    expect(info.size).toBeGreaterThan(0);
    const head = (await readFile(track.derivedPath)).subarray(0, 12);
    expect(head.subarray(4, 8).toString('latin1')).toBe('ftyp');
    expect(captured.some((line) => line.msg === 'media.derivative produced')).toBe(true);
    // The original is untouched: the cache is a copy, not a conversion in place.
    expect((await stat(join(dataDir, 'library', 'Cache Artist/Cache Album/01 Cache.m4a'))).size).toBeGreaterThan(0);
  });

  it('is a cache hit on the second run and never spawns ffmpeg twice', async () => {
    const track = await seedTrack('wma', 'wma', '07-wma-track.wma', 'Cache Artist/Cache Album/02 Cache.wma');
    const ctx = context();
    const first = await runDerivativeJob(
      ctx,
      { trackId: track.trackId },
      { runFfmpeg: countingFfmpeg },
    );
    expect(first.status).toBe('produced');
    const before = (await stat(track.derivedPath)).mtimeMs;
    await utimes(track.derivedPath, new Date(Date.now() - 60_000), new Date(Date.now() - 60_000));

    captured = [];
    const second = await runDerivativeJob(
      ctx,
      { trackId: track.trackId },
      { runFfmpeg: countingFfmpeg },
    );
    expect(second.status).toBe('cached');
    expect(second.bytes).toBe(first.bytes);
    expect(ffmpegRuns).toBe(1);
    expect(captured.some((line) => line.msg === 'media.derivative cache hit')).toBe(true);
    // The hit touches the file, which is what makes the eviction LRU rather than FIFO.
    expect((await stat(track.derivedPath)).mtimeMs).toBeGreaterThan(before);
  });

  it('leaves no derivative and no temporary file when the encoder fails', async () => {
    const track = await seedTrack('alac', 'mp4', '03-alac.m4a', 'Cache Artist/Cache Album/03 Cache.m4a');
    const failing: FfmpegRunner = async () => {
      ffmpegRuns += 1;
      throw new Error('ffmpeg_exit_1: invalid data');
    };
    await expect(
      runDerivativeJob(context(), { trackId: track.trackId }, { runFfmpeg: failing }),
    ).rejects.toThrow(/ffmpeg_exit_1/);

    await expect(stat(track.derivedPath)).rejects.toThrow();
    const dir = join(dataDir, 'derived', 'transcode', track.sha256);
    const leftovers = (await readdir(dir).catch(() => [] as string[])).filter((file) =>
      file.startsWith(DERIVATIVE_TEMP_PREFIX),
    );
    expect(leftovers).toEqual([]);
  });

  it('enforces the configured size cap by evicting the derivative it just produced', async () => {
    const track = await seedTrack('alac', 'mp4', '03-alac.m4a', 'Cache Artist/Cache Album/04 Cache.m4a');
    const tiny = { ...baseConfig, transcodeCacheMaxBytes: 1024 };
    const outcome = await runDerivativeJob(
      context(tiny),
      { trackId: track.trackId },
      { runFfmpeg: countingFfmpeg },
    );
    expect(outcome.status).toBe('produced');
    expect(outcome.bytes).toBeGreaterThan(1024);
    expect(outcome.evicted).toBe(1);
    await expect(stat(track.derivedPath)).rejects.toThrow();
  });

  it('skips a codec the clients already decode without spawning ffmpeg', async () => {
    const track = await seedTrack('flac', 'flac', '01-test-track.flac', 'Cache Artist/Cache Album/05 Cache.flac');
    const outcome = await runDerivativeJob(
      context(),
      { trackId: track.trackId },
      { runFfmpeg: countingFfmpeg },
    );
    expect(outcome).toMatchObject({ status: 'skipped', reason: 'codec_not_transcodable' });
    expect(ffmpegRuns).toBe(0);
  });

  it('skips a track that no longer exists instead of failing the job', async () => {
    const outcome = await runDerivativeJob(context(), { trackId: uuidv7() });
    expect(outcome).toMatchObject({ status: 'skipped', reason: 'track_missing' });
  });

  it('library.gc reaps a derivative whose track is gone, after the one-hour grace', async () => {
    const track = await seedTrack('alac', 'mp4', '03-alac.m4a', 'Cache Artist/Cache Album/06 Cache.m4a');
    expect(
      (await runDerivativeJob(context(), { trackId: track.trackId }, { runFfmpeg: countingFfmpeg }))
        .status,
    ).toBe('produced');
    await sql`DELETE FROM tracks WHERE id = ${track.trackId}`;

    const fresh = await runGc(context());
    expect(fresh.orphanDerivatives).toBe(0);
    expect((await stat(track.derivedPath)).size).toBeGreaterThan(0);

    const twoHoursAgo = new Date(Date.now() - 2 * 60 * 60 * 1000);
    await utimes(track.derivedPath, twoHoursAgo, twoHoursAgo);
    const swept = await runGc(context());
    expect(swept.orphanDerivatives).toBe(1);
    await expect(stat(track.derivedPath)).rejects.toThrow();
  });
  it('library.gc sweeps orphan metadata_enrichments rows for missing artists, albums and tracks', async () => {
    const track = await seedTrack(
      'flac',
      'flac',
      '01-test-track.flac',
      'Cache Artist/Cache Album/07 Cache.flac',
    );
    const rows = await sql<{ album_id: string; artist_id: string }[]>`
      SELECT t.album_id, al.album_artist_id AS artist_id
      FROM tracks t JOIN albums al ON al.id = t.album_id
      WHERE t.id = ${track.trackId}
    `;
    const { album_id: albumId, artist_id: artistId } = rows[0]!;
    const present = [
      ['artist', artistId],
      ['album', albumId],
      ['track', track.trackId],
    ] as const;
    const orphanIds = [uuidv7(), uuidv7(), uuidv7()];
    const orphanTypes = ['artist', 'album', 'track'] as const;
    const all = [
      ...present,
      ...orphanTypes.map((entityType, index) => [entityType, orphanIds[index]!] as const),
    ];
    for (const [entityType, entityId] of all) {
      await sql`
        INSERT INTO metadata_enrichments
          (entity_type, entity_id, source, musicbrainz_id, payload)
        VALUES (
          ${entityType}, ${entityId}, 'musicbrainz', '11111111-1111-8111-8111-111111111111',
          ${sql.json({ source: 'musicbrainz' })}
        )
      `;
    }

    const swept = await runGc(context());
    expect(swept.orphanEnrichments).toBe(3);
    const remaining = await sql<{ entity_type: string; entity_id: string }[]>`
      SELECT entity_type, entity_id FROM metadata_enrichments
    `;
    expect(remaining.map((row) => `${row.entity_type}:${row.entity_id}`).sort()).toEqual(
      present.map(([entityType, entityId]) => `${entityType}:${entityId}`).sort(),
    );
  });
});
