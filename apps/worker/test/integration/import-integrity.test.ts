/**
 * ADR-0025 end to end through `importUpload` against real Postgres and the real ffmpeg: corrupt
 * FLAC is repaired losslessly (tags and cover kept, new digest indexed), unrecoverable FLAC and
 * corrupt MP3 fail with the non-retryable `file_damaged` code, healthy files are untouched, and a
 * missing ffmpeg binary stays a retryable `import_failed` infrastructure error.
 *
 * Corrupt inputs are synthesized from the committed 2 s fixtures at test time; no damaged files
 * are committed.
 */
import { createHash } from 'node:crypto';
import { spawn } from 'node:child_process';
import type { Dirent } from 'node:fs';
import { chmod, mkdir, mkdtemp, readFile, readdir, rm, stat, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { JOB_RETRY_LIMIT, uuidv7, type Sql } from '@berrydisco/db';
import { sha256File } from '@berrydisco/fs';
import {
  fixture,
  makeTestConfig,
  openTestDatabase,
  resetDatabase,
  seedAdmin,
} from '@berrydisco/test-utils';
import { IntegrityUnavailableError } from '../../src/audio-integrity.js';
import { importUpload, type WorkerContext } from '../../src/import.js';

const silentLogger = {
  info: () => undefined,
  warn: () => undefined,
  error: () => undefined,
};

const DAMAGED_MESSAGE = 'The file is damaged and could not be repaired.';

let sql: Sql;
let ctx: WorkerContext;
let dataDir: string;
let cleanupDataDir: () => Promise<void>;

beforeAll(async () => {
  const testConfig = await makeTestConfig();
  dataDir = testConfig.dataDir;
  cleanupDataDir = testConfig.cleanup;
  sql = await openTestDatabase();
  ctx = {
    sql,
    config: testConfig.config,
    libraryRoot: join(dataDir, 'library'),
    derivedRoot: join(dataDir, 'derived'),
    inboxRoot: join(dataDir, 'inbox'),
    logger: silentLogger,
  };
  await mkdir(ctx.libraryRoot, { recursive: true });
  await mkdir(ctx.inboxRoot, { recursive: true });
});

afterAll(async () => {
  await sql.end({ timeout: 5 });
  await cleanupDataDir();
});

async function resetState(): Promise<void> {
  await resetDatabase(sql);
  await seedAdmin(sql, ctx.config);
  await rm(ctx.libraryRoot, { recursive: true, force: true });
  await rm(ctx.inboxRoot, { recursive: true, force: true });
  await rm(ctx.derivedRoot, { recursive: true, force: true });
  await mkdir(ctx.libraryRoot, { recursive: true });
  await mkdir(ctx.inboxRoot, { recursive: true });
  await mkdir(join(ctx.derivedRoot, 'cover'), { recursive: true });
}

beforeEach(async () => {
  await resetState();
});

async function fakeFfmpegScript(
  body: string,
): Promise<{ path: string; cleanup: () => Promise<void> }> {
  const dir = await mkdtemp(join(dataDir, 'fake-ffmpeg-'));
  const path = join(dir, 'ffmpeg');
  await writeFile(path, `#!/bin/sh\n${body}\n`, 'utf8');
  await chmod(path, 0o755);
  return { path, cleanup: () => rm(dir, { recursive: true, force: true }) };
}

/** A minimal PCM WAV header + silent frames for metadata-limit ordering tests. */
function wavBytes(options: { sampleRate?: number; channels?: number } = {}): Buffer {
  const sampleRate = options.sampleRate ?? 44_100;
  const channels = options.channels ?? 1;
  const bits = 16;
  const blockAlign = (channels * bits) / 8;
  const frames = 1024;
  const dataSize = frames * blockAlign;
  const bytes = Buffer.alloc(44 + dataSize);
  bytes.write('RIFF', 0);
  bytes.writeUInt32LE(36 + dataSize, 4);
  bytes.write('WAVE', 8);
  bytes.write('fmt ', 12);
  bytes.writeUInt32LE(16, 16);
  bytes.writeUInt16LE(1, 20);
  bytes.writeUInt16LE(channels, 22);
  bytes.writeUInt32LE(sampleRate, 24);
  bytes.writeUInt32LE(sampleRate * blockAlign, 28);
  bytes.writeUInt16LE(blockAlign, 32);
  bytes.writeUInt16LE(bits, 34);
  bytes.write('data', 36);
  bytes.writeUInt32LE(dataSize, 40);
  return bytes;
}

interface SeededUpload {
  uploadId: string;
  importId: string;
}

/** The rows `POST /uploads` and `/complete` write, with the bytes already staged as one chunk. */
async function seedUpload(
  filename: string,
  bytes: Buffer,
  options: { declaredSha256?: string } = {},
): Promise<SeededUpload> {
  const uploadId = uuidv7();
  const importId = uuidv7();
  const dir = join(ctx.inboxRoot, uploadId);
  await mkdir(dir, { recursive: true });
  await writeFile(join(dir, '0.part'), bytes);
  await sql`
    INSERT INTO uploads (
      id, status, original_filename, declared_size, content_type, chunk_size, chunk_count,
      bytes_received, sha256_declared, expires_at
    ) VALUES (
      ${uploadId}, 'complete', ${filename}, ${bytes.length}, 'application/octet-stream',
      ${bytes.length}, 1, ${bytes.length}, ${options.declaredSha256 ?? null},
      now() + interval '2 hours'
    )
  `;
  await sql`
    INSERT INTO import_jobs (id, upload_id, status, progress)
    VALUES (${importId}, ${uploadId}, 'queued', 0)
  `;
  return { uploadId, importId };
}

interface ImportJobRow {
  status: string;
  attempts: number;
  track_id: string | null;
  error_code: string | null;
  error_message: string | null;
  warnings: unknown;
}

async function job(importId: string): Promise<ImportJobRow> {
  const rows = await sql<ImportJobRow[]>`
    SELECT status, attempts, track_id, error_code, error_message, warnings
    FROM import_jobs WHERE id = ${importId}
  `;
  return rows[0]!;
}

interface TrackRow {
  id: string;
  title: string;
  sha256: string;
  file_size: string | number;
  file_path: string;
  codec: string;
  container: string;
  year: number | null;
  genre: string | null;
  track_no: number;
  duration_ms: number;
  artist: string;
  album: string;
  cover_sha256: string | null;
}

async function trackRows(): Promise<TrackRow[]> {
  return sql<TrackRow[]>`
    SELECT t.id, t.title, t.sha256, t.file_size, t.file_path, t.codec, t.container,
           t.year, t.track_no, t.duration_ms, g.name AS genre,
           a.name AS artist, al.title AS album, al.cover_sha256
    FROM tracks t
    JOIN track_artists ta ON ta.track_id = t.id AND ta.position = 0
    JOIN artists a ON a.id = ta.artist_id
    JOIN albums al ON al.id = t.album_id
    LEFT JOIN genres g ON g.id = t.genre_id
  `;
}

async function libraryFiles(): Promise<string[]> {
  const found: string[] = [];
  const walk = async (dir: string): Promise<void> => {
    let entries: Dirent[];
    try {
      entries = await readdir(dir, { withFileTypes: true });
    } catch {
      return;
    }
    for (const entry of entries) {
      const full = join(dir, entry.name);
      if (entry.isDirectory()) await walk(full);
      else if (entry.isFile()) found.push(full);
    }
  };
  await walk(ctx.libraryRoot);
  return found.sort();
}

async function expectInboxGone(uploadId: string): Promise<void> {
  await expect(stat(join(ctx.inboxRoot, uploadId))).rejects.toMatchObject({ code: 'ENOENT' });
}

/** Independent `ffmpeg -xerror` decode check, not routed through the module under test. */
function decodeCheck(
  path: string,
  demuxer: string,
): Promise<{ code: number | null; stderr: string }> {
  return new Promise((resolvePromise) => {
    const child = spawn(
      'ffmpeg',
      [
        '-nostdin',
        '-hide_banner',
        '-loglevel',
        'error',
        '-nostats',
        '-xerror',
        '-protocol_whitelist',
        'file',
        '-f',
        demuxer,
        '-i',
        path,
        '-map',
        '0:a:0',
        '-f',
        'null',
        '-',
      ],
      { stdio: ['ignore', 'ignore', 'pipe'] },
    );
    let stderr = '';
    child.stderr?.on('data', (chunk: Buffer) => {
      stderr += chunk.toString('utf8');
    });
    child.once('error', (error) => resolvePromise({ code: -1, stderr: error.message }));
    child.once('close', (code) => resolvePromise({ code, stderr }));
  });
}

function sha256(data: Uint8Array): string {
  return createHash('sha256').update(data).digest('hex');
}

/** End of the FLAC metadata blocks: the first byte of the audio frames. */
function flacAudioOffset(bytes: Buffer): number {
  let offset = 4;
  for (;;) {
    const header = bytes[offset];
    if (header === undefined) throw new Error('malformed_flac');
    const last = (header & 0x80) !== 0;
    const length = (bytes[offset + 1]! << 16) | (bytes[offset + 2]! << 8) | bytes[offset + 3]!;
    offset += 4 + length;
    if (last) return offset;
  }
}

function corruptFlac(bytes: Buffer, mode: 'flip' | 'truncate'): Buffer {
  if (mode === 'truncate') {
    return Buffer.from(bytes.subarray(0, Math.floor(bytes.length * 0.6)));
  }
  const corrupted = Buffer.from(bytes);
  const audioStart = flacAudioOffset(corrupted);
  const at = audioStart + Math.floor((corrupted.length - audioStart) * 0.6);
  for (let index = 0; index < 300 && at + index < corrupted.length; index += 1) {
    corrupted[at + index] = corrupted[at + index]! ^ 0x5a;
  }
  return corrupted;
}

/** Zero the STREAMINFO fields so the file still starts with `fLaC` but cannot be decoded. */
function corruptFlacMetadata(bytes: Buffer): Buffer {
  const corrupted = Buffer.from(bytes);
  corrupted.fill(0, 8, 42);
  return corrupted;
}

function corruptMp3(bytes: Buffer): Buffer {
  const corrupted = Buffer.from(bytes);
  const at = Math.floor(corrupted.length / 2);
  for (let index = 0; index < 400 && at + index < corrupted.length; index += 1) {
    corrupted[at + index] = corrupted[at + index]! ^ 0xa5;
  }
  return corrupted;
}

describe('import.upload integrity validation and repair (ADR-0025)', () => {
  for (const mode of ['flip', 'truncate'] as const) {
    it(`repairs a ${mode === 'flip' ? 'byte-corrupted' : 'truncated'} FLAC and indexes the repaired bytes`, async () => {
      const healthy = await readFile(fixture('01-test-track.flac'));
      const corrupt = corruptFlac(healthy, mode);
      const corruptSha = sha256(corrupt);
      const seeded = await seedUpload('01-test-track.flac', corrupt);

      await importUpload(ctx, seeded.importId, seeded.uploadId, 0, JOB_RETRY_LIMIT);

      const finished = await job(seeded.importId);
      expect(finished.status).toBe('succeeded');
      expect(finished.warnings).toEqual([]);
      expect(finished.error_code).toBeNull();
      expect(finished.track_id).toBeTruthy();

      const rows = await trackRows();
      expect(rows).toHaveLength(1);
      const track = rows[0]!;
      expect(track.id).toBe(finished.track_id);
      expect(track.title).toBe('Test Track');
      expect(track.artist).toBe('Test Artist');
      expect(track.album).toBe('Test Album');
      expect(track.year).toBe(2020);
      expect(track.genre).toBe('Techno');
      expect(track.track_no).toBe(1);
      expect(track.duration_ms).toBeGreaterThan(0);
      if (mode === 'flip') expect(track.duration_ms).toBeGreaterThan(1500);
      expect(track.duration_ms).toBeLessThanOrEqual(2500);
      expect(track.cover_sha256).toBeTruthy();
      expect(track.codec).toBe('flac');
      expect(track.container).toBe('flac');
      expect(track.sha256).not.toBe(corruptSha);

      const storedPath = join(ctx.libraryRoot, track.file_path);
      const storedInfo = await stat(storedPath);
      expect(Number(track.file_size)).toBe(storedInfo.size);
      expect(track.sha256).toBe(await sha256File(storedPath));
      expect(await libraryFiles()).toEqual([storedPath]);

      const decoded = await decodeCheck(storedPath, 'flac');
      expect(decoded.stderr).toBe('');
      expect(decoded.code).toBe(0);
      await expectInboxGone(seeded.uploadId);

      // Compare the repaired row's cover and duration against a healthy import of the same fixture.
      const repairedCover = track.cover_sha256;
      const repairedDuration = track.duration_ms;
      await resetState();
      const healthyUpload = await seedUpload('01-test-track.flac', healthy);
      await importUpload(ctx, healthyUpload.importId, healthyUpload.uploadId, 0, JOB_RETRY_LIMIT);
      expect((await job(healthyUpload.importId)).status).toBe('succeeded');
      const healthyTrack = (await trackRows())[0]!;
      expect(healthyTrack.cover_sha256).toBeTruthy();
      expect(repairedCover).toBe(healthyTrack.cover_sha256);
      if (mode === 'flip') {
        expect(Math.abs(repairedDuration - healthyTrack.duration_ms)).toBeLessThan(150);
      } else {
        expect(repairedDuration).toBeLessThan(healthyTrack.duration_ms);
      }
    });
  }

  it('fails an unrecoverable FLAC with non-retryable file_damaged and removes the inbox', async () => {
    const healthy = await readFile(fixture('01-test-track.flac'));
    const cases: Array<{ name: string; bytes: Buffer }> = [
      { name: 'tiny', bytes: Buffer.from(healthy.subarray(0, 100)) },
      { name: 'bad-metadata', bytes: corruptFlacMetadata(healthy) },
    ];

    for (const item of cases) {
      const seeded = await seedUpload('01-test-track.flac', item.bytes);
      await importUpload(ctx, seeded.importId, seeded.uploadId, 0, JOB_RETRY_LIMIT);

      const failed = await job(seeded.importId);
      expect(failed.status, item.name).toBe('failed');
      expect(failed.error_code, item.name).toBe('file_damaged');
      expect(failed.error_message, item.name).toBe(DAMAGED_MESSAGE);
      expect(failed.track_id, item.name).toBeNull();
      await expectInboxGone(seeded.uploadId);
    }

    expect(await trackRows()).toHaveLength(0);
    expect(await libraryFiles()).toEqual([]);
  });

  it('fails a corrupt MP3 as file_damaged without indexing a track', async () => {
    const healthy = await readFile(fixture('02-mp3-track.mp3'));
    const corrupt = corruptMp3(healthy);
    const seeded = await seedUpload('02-mp3-track.mp3', corrupt);

    await importUpload(ctx, seeded.importId, seeded.uploadId, 0, JOB_RETRY_LIMIT);

    const failed = await job(seeded.importId);
    expect(failed.status).toBe('failed');
    expect(failed.error_code).toBe('file_damaged');
    expect(failed.error_message).toBe(DAMAGED_MESSAGE);
    expect(failed.track_id).toBeNull();
    expect(await trackRows()).toHaveLength(0);
    expect(await libraryFiles()).toEqual([]);
    await expectInboxGone(seeded.uploadId);
  });

  for (const name of ['01-test-track.flac', '02-mp3-track.mp3']) {
    it(`imports healthy ${name} with unchanged bytes, digest and no warnings`, async () => {
      const original = await readFile(fixture(name));
      const originalSha = sha256(original);
      const seeded = await seedUpload(name, original);

      await importUpload(ctx, seeded.importId, seeded.uploadId, 0, JOB_RETRY_LIMIT);

      const finished = await job(seeded.importId);
      expect(finished.status).toBe('succeeded');
      expect(finished.error_code).toBeNull();
      expect(finished.warnings).toEqual([]);
      expect(finished.track_id).toBeTruthy();

      const rows = await trackRows();
      expect(rows).toHaveLength(1);
      const track = rows[0]!;
      expect(track.sha256).toBe(originalSha);
      expect(Number(track.file_size)).toBe(original.length);
      const storedPath = join(ctx.libraryRoot, track.file_path);
      expect(await readFile(storedPath)).toEqual(original);
      expect(await libraryFiles()).toEqual([storedPath]);
      const decoded = await decodeCheck(storedPath, name.endsWith('.flac') ? 'flac' : 'mp3');
      expect(decoded.stderr).toBe('');
      expect(decoded.code).toBe(0);
      await expectInboxGone(seeded.uploadId);
    });
  }

  it('checks duplicates against the repaired digest, not the uploaded corrupt digest', async () => {
    const healthy = await readFile(fixture('01-test-track.flac'));
    const corrupt = corruptFlac(healthy, 'flip');
    const corruptSha = sha256(corrupt);

    const first = await seedUpload('01-test-track.flac', corrupt, {
      declaredSha256: corruptSha,
    });
    await importUpload(ctx, first.importId, first.uploadId, 0, JOB_RETRY_LIMIT);
    const firstJob = await job(first.importId);
    expect(['succeeded', 'partial']).toContain(firstJob.status);
    expect(firstJob.track_id).toBeTruthy();
    const firstTrack = (await trackRows())[0]!;
    const storedPath = join(ctx.libraryRoot, firstTrack.file_path);
    const repairedSha = firstTrack.sha256;
    expect(repairedSha).not.toBe(corruptSha);

    // Uploading the pre-repair bytes again repairs to the same stored digest; the existing track
    // is reused, leaving one row and one library file.
    const second = await seedUpload('01-test-track.flac', corrupt, {
      declaredSha256: corruptSha,
    });
    await importUpload(ctx, second.importId, second.uploadId, 0, JOB_RETRY_LIMIT);
    const secondJob = await job(second.importId);
    expect(['succeeded', 'partial']).toContain(secondJob.status);
    expect(secondJob.track_id).toBe(firstJob.track_id);
    const rows = await trackRows();
    expect(rows).toHaveLength(1);
    expect(rows[0]!.sha256).toBe(repairedSha);
    expect(await libraryFiles()).toEqual([storedPath]);
    await expectInboxGone(first.uploadId);
    await expectInboxGone(second.uploadId);
  });

  it('treats a missing ffmpeg binary as retryable import_failed, never file_damaged', async () => {
    const healthy = await readFile(fixture('01-test-track.flac'));
    const corrupt = corruptFlac(healthy, 'flip');
    const seeded = await seedUpload('01-test-track.flac', corrupt);
    const brokenCtx: WorkerContext = {
      ...ctx,
      config: { ...ctx.config, ffmpegPath: join(dataDir, 'no-such-ffmpeg-binary') },
    };

    // First attempt keeps the job retryable and its staged chunks in place.
    await expect(
      importUpload(brokenCtx, seeded.importId, seeded.uploadId, 0, JOB_RETRY_LIMIT),
    ).rejects.toBeInstanceOf(IntegrityUnavailableError);
    const retrying = await job(seeded.importId);
    expect(retrying.status).toBe('queued');
    expect(retrying.error_code).toBeNull();
    expect(retrying.attempts).toBe(1);
    expect((await stat(join(ctx.inboxRoot, seeded.uploadId))).isDirectory()).toBe(true);

    // At the retry ceiling it fails as import_failed (not file_damaged) and cleans the inbox.
    await importUpload(brokenCtx, seeded.importId, seeded.uploadId, JOB_RETRY_LIMIT, JOB_RETRY_LIMIT);
    const terminal = await job(seeded.importId);
    expect(terminal.status).toBe('failed');
    expect(terminal.error_code).toBe('import_failed');
    expect(terminal.error_message).toBe('The file could not be imported.');
    expect(terminal.track_id).toBeNull();
    expect(await trackRows()).toHaveLength(0);
    expect(await libraryFiles()).toEqual([]);
    await expectInboxGone(seeded.uploadId);
  });
  it('classifies an external signal kill as retryable import_failed, never file_damaged', async () => {
    const healthy = await readFile(fixture('01-test-track.flac'));
    const killed = await fakeFfmpegScript('kill -KILL $$');
    try {
      const seeded = await seedUpload('01-test-track.flac', healthy);
      const killedCtx: WorkerContext = {
        ...ctx,
        config: { ...ctx.config, ffmpegPath: killed.path },
      };

      await expect(
        importUpload(killedCtx, seeded.importId, seeded.uploadId, 0, JOB_RETRY_LIMIT),
      ).rejects.toBeInstanceOf(IntegrityUnavailableError);
      const retrying = await job(seeded.importId);
      expect(retrying.status).toBe('queued');
      expect(retrying.error_code).toBeNull();
      expect(retrying.attempts).toBe(1);
      expect((await stat(join(ctx.inboxRoot, seeded.uploadId))).isDirectory()).toBe(true);

      await importUpload(
        killedCtx,
        seeded.importId,
        seeded.uploadId,
        JOB_RETRY_LIMIT,
        JOB_RETRY_LIMIT,
      );
      const terminal = await job(seeded.importId);
      expect(terminal.status).toBe('failed');
      expect(terminal.error_code).toBe('import_failed');
      expect(terminal.error_message).toBe('The file could not be imported.');
      expect(terminal.track_id).toBeNull();
      expect(await trackRows()).toHaveLength(0);
      await expectInboxGone(seeded.uploadId);
    } finally {
      await killed.cleanup();
    }
  });

  it('classifies a repair ENOSPC failure as retryable import_failed, never file_damaged', async () => {
    const healthy = await readFile(fixture('01-test-track.flac'));
    const corrupt = corruptFlac(healthy, 'flip');
    const enospc = await fakeFfmpegScript(
      [
        'for arg in "$@"; do',
        '  if [ "$arg" = "-xerror" ]; then',
        '    echo "invalid sync code" >&2',
        '    exit 1',
        '  fi',
        'done',
        'echo "Error opening output file: No space left on device" >&2',
        'exit 1',
      ].join('\n'),
    );
    try {
      const seeded = await seedUpload('01-test-track.flac', corrupt);
      const enospcCtx: WorkerContext = {
        ...ctx,
        config: { ...ctx.config, ffmpegPath: enospc.path },
      };

      await expect(
        importUpload(enospcCtx, seeded.importId, seeded.uploadId, 0, JOB_RETRY_LIMIT),
      ).rejects.toBeInstanceOf(IntegrityUnavailableError);
      const retrying = await job(seeded.importId);
      expect(retrying.status).toBe('queued');
      expect(retrying.error_code).toBeNull();

      await importUpload(
        enospcCtx,
        seeded.importId,
        seeded.uploadId,
        JOB_RETRY_LIMIT,
        JOB_RETRY_LIMIT,
      );
      const terminal = await job(seeded.importId);
      expect(terminal.status).toBe('failed');
      expect(terminal.error_code).toBe('import_failed');
      expect(terminal.error_message).toBe('The file could not be imported.');
      expect(terminal.track_id).toBeNull();
      expect(await trackRows()).toHaveLength(0);
      expect(await libraryFiles()).toEqual([]);
      await expectInboxGone(seeded.uploadId);
    } finally {
      await enospc.cleanup();
    }
  });

  it('rejects over-limit duration, sample rate and channels before running ffmpeg', async () => {
    const broken = join(dataDir, 'no-such-ffmpeg-for-limit-check');
    const brokenCtx: WorkerContext = {
      ...ctx,
      config: { ...ctx.config, ffmpegPath: broken },
    };

    const longUpload = await seedUpload('01-test-track.flac', await readFile(fixture('01-test-track.flac')));
    const durationCtx: WorkerContext = {
      ...brokenCtx,
      config: { ...brokenCtx.config, maxTrackDurationSec: 1 },
    };
    await importUpload(durationCtx, longUpload.importId, longUpload.uploadId, 0, JOB_RETRY_LIMIT);
    const durationJob = await job(longUpload.importId);
    expect(durationJob.status).toBe('failed');
    expect(durationJob.error_code).toBe('import_failed');
    expect(durationJob.error_message).toBe('The track exceeds limits.maxTrackDurationSec.');
    await expectInboxGone(longUpload.uploadId);

    const rateUpload = await seedUpload('rate.wav', wavBytes({ sampleRate: 768_001 }));
    await importUpload(brokenCtx, rateUpload.importId, rateUpload.uploadId, 0, JOB_RETRY_LIMIT);
    const rateJob = await job(rateUpload.importId);
    expect(rateJob.status).toBe('failed');
    expect(rateJob.error_code).toBe('import_failed');
    expect(rateJob.error_message).toBe('The sample rate exceeds 768 kHz.');
    await expectInboxGone(rateUpload.uploadId);

    const channelsUpload = await seedUpload('channels.wav', wavBytes({ channels: 9 }));
    await importUpload(brokenCtx, channelsUpload.importId, channelsUpload.uploadId, 0, JOB_RETRY_LIMIT);
    const channelsJob = await job(channelsUpload.importId);
    expect(channelsJob.status).toBe('failed');
    expect(channelsJob.error_code).toBe('import_failed');
    expect(channelsJob.error_message).toBe('The track has more than 8 channels.');
    await expectInboxGone(channelsUpload.uploadId);
    expect(await trackRows()).toHaveLength(0);
  });
});
