/**
 * ADR-0031 worker pipeline end to end against real Postgres and the real ffmpeg:
 * queued -> downloading -> validating -> importing -> succeeded through a synthetic upload,
 * duplicate detection, size mismatch, damaged bytes, suspected-lossy confirmation and expiry.
 */
import { spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdir, readFile, rm, stat, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { uuidv7, type Sql } from '@berrydisco/db';
import type { QueueName } from '@berrydisco/db';
import type { SoulseekClient, SlskdSearchState, SlskdTransfer } from '@berrydisco/soulseek';
import { SoulseekUnavailableError } from '@berrydisco/soulseek';
import { makeTestConfig, openTestDatabase, resetDatabase, seedAdmin } from '@berrydisco/test-utils';
import { importUpload, type WorkerContext } from '../../src/import.js';
import { advanceSoulseekDownload } from '../../src/soulseek.js';

const silentLogger = {
  info: () => undefined,
  warn: () => undefined,
  error: () => undefined,
};

interface FakeSoulseek extends SoulseekClient {
  enqueueInputs: { batchId: string; username: string; filename: string; sizeBytes: number }[];
  transfers: SlskdTransfer[];
  enqueueOutcome: 'ok' | 'offline' | 'unavailable' | 'duplicate';
}

function fakeSoulseek(): FakeSoulseek {
  const fake: FakeSoulseek = {
    enqueueInputs: [],
    transfers: [],
    enqueueOutcome: 'ok',
    async startSearch(): Promise<SlskdSearchState> {
      throw new Error('not used');
    },
    async getSearch(): Promise<SlskdSearchState | null> {
      return null;
    },
    async enqueueDownload(input) {
      fake.enqueueInputs.push(input);
      if (fake.enqueueOutcome === 'unavailable') throw new SoulseekUnavailableError('network');
      if (fake.enqueueOutcome === 'offline') {
        return { enqueued: false, failures: [{ filename: input.filename, message: 'peer_offline' }] };
      }
      if (fake.enqueueOutcome === 'duplicate') {
        return { enqueued: false, failures: [{ filename: input.filename, message: 'duplicate' }] };
      }
      return { enqueued: true, failures: [] };
    },
    async listDownloads() {
      return fake.transfers;
    },
    async cancelDownload() {
      return undefined;
    },
  };
  return fake;
}

let sql: Sql;
let ctx: WorkerContext;
let fake: FakeSoulseek;
let cleanupDataDir: () => Promise<void>;
let dataDir: string;
const enqueued: { queue: QueueName; data: Record<string, unknown> }[] = [];

beforeAll(async () => {
  const testConfig = await makeTestConfig({ soulseekEnabled: true, soulseekBaseUrl: 'http://slskd:5030' });
  dataDir = testConfig.dataDir;
  cleanupDataDir = testConfig.cleanup;
  sql = await openTestDatabase();
  fake = fakeSoulseek();
  ctx = {
    sql,
    config: testConfig.config,
    libraryRoot: join(dataDir, 'library'),
    derivedRoot: join(dataDir, 'derived'),
    inboxRoot: join(dataDir, 'inbox'),
    logger: silentLogger,
    soulseek: fake,
    enqueue: async (queue, data) => {
      enqueued.push({ queue, data: data as Record<string, unknown> });
      return 'test-job';
    },
  };
});

afterAll(async () => {
  await sql.end({ timeout: 5 });
  await cleanupDataDir();
});

beforeEach(async () => {
  await resetDatabase(sql);
  await seedAdmin(sql, ctx.config);
  for (const dir of [ctx.libraryRoot, ctx.inboxRoot, ctx.derivedRoot, ctx.config.soulseekDownloadsDir]) {
    await rm(dir, { recursive: true, force: true });
    await mkdir(dir, { recursive: true });
  }
  await mkdir(join(ctx.derivedRoot, 'cover'), { recursive: true });
  fake.enqueueInputs = [];
  fake.transfers = [];
  fake.enqueueOutcome = 'ok';
  enqueued.length = 0;
});

function ffmpeg(args: string[]): Promise<void> {
  return new Promise((resolvePromise, reject) => {
    const child = spawn(ctx.config.ffmpegPath, args, { stdio: ['ignore', 'ignore', 'pipe'] });
    let stderr = '';
    child.stderr?.on('data', (chunk) => {
      stderr += String(chunk);
    });
    child.once('error', reject);
    child.once('close', (code) => {
      if (code === 0) resolvePromise();
      else reject(new Error(`ffmpeg failed (${code}): ${stderr.slice(-200)}`));
    });
  });
}

async function fullBandFlac(): Promise<Buffer> {
  const target = join(dataDir, `white-${uuidv7()}.flac`);
  await ffmpeg([
    '-y',
    '-f',
    'lavfi',
    '-i',
    'anoisesrc=d=1.2:c=white:r=44100:a=0.2',
    '-c:a',
    'flac',
    target,
  ]);
  const bytes = await readFile(target);
  await rm(target, { force: true });
  return bytes;
}

async function lowPassedFlac(): Promise<Buffer> {
  const target = join(dataDir, `lowpass-${uuidv7()}.flac`);
  await ffmpeg([
    '-y',
    '-f',
    'lavfi',
    '-i',
    'anoisesrc=d=1.2:c=white:r=44100:a=0.2',
    '-af',
    'lowpass=f=12000:poles=2,lowpass=f=12000:poles=2,lowpass=f=12000:poles=2',
    '-c:a',
    'flac',
    target,
  ]);
  const bytes = await readFile(target);
  await rm(target, { force: true });
  return bytes;
}

async function seedDownload(options: {
  displayFilename: string;
  extension: string;
  sizeBytes: number;
  status?: string;
  updatedAtSql?: string;
}): Promise<string> {
  const id = uuidv7();
  const updatedAt = options.updatedAtSql ?? 'now()';
  await sql.unsafe(
    `INSERT INTO soulseek_downloads (
      id, status, progress, search_id, result_id, username, remote_filename, display_filename,
      folder, extension, size_bytes, updated_at
    ) VALUES (
      $1, $2, 0, $3, $4, 'peer_one', $5, $6, 'Music\\Album', $7, $8, ${updatedAt}
    )`,
    [
      id,
      options.status ?? 'queued',
      uuidv7(),
      createHash('sha256').update(id).digest('hex').slice(0, 32),
      `Music\\Album\\${options.displayFilename}`,
      options.displayFilename,
      options.extension,
      options.sizeBytes,
    ],
  );
  return id;
}

async function seedCompletedTransfer(
  downloadId: string,
  bytes: Buffer,
  batchId: string,
  displayFilename: string,
): Promise<void> {
  await sql`
    UPDATE soulseek_downloads SET status = 'downloading', batch_id = ${batchId} WHERE id = ${downloadId}
  `;
  const directory = join(ctx.config.soulseekDownloadsDir, batchId);
  await mkdir(directory, { recursive: true });
  await writeFile(join(directory, displayFilename), bytes);
  fake.transfers = [
    {
      id: uuidv7(),
      batchId,
      username: 'peer_one',
      filename: `Music\\Album\\${displayFilename}`,
      size: bytes.length,
      state: 'Completed, Succeeded',
      bytesTransferred: bytes.length,
      percentComplete: 100,
      placeInQueue: null,
      exception: null,
    },
  ];
}

async function downloadRow(id: string): Promise<Record<string, unknown>> {
  const rows = await sql<Record<string, unknown>[]>`SELECT * FROM soulseek_downloads WHERE id = ${id}`;
  return rows[0]!;
}

describe('Soulseek worker pipeline', () => {
  it('queues, validates and imports a completed download through import.upload', async () => {
    const bytes = await fullBandFlac();
    const id = await seedDownload({ displayFilename: '01 Xtal.flac', extension: 'flac', sizeBytes: bytes.length });

    await advanceSoulseekDownload(ctx, id);
    expect((await downloadRow(id)).status).toBe('downloading');
    expect(fake.enqueueInputs).toHaveLength(1);
    const batchId = fake.enqueueInputs[0]!.batchId;

    // Progress updates while the peer is still sending.
    await sql`UPDATE soulseek_downloads SET progress = 0 WHERE id = ${id}`;
    fake.transfers = [
      {
        id: uuidv7(),
        batchId,
        username: 'peer_one',
        filename: 'Music\\Album\\01 Xtal.flac',
        size: bytes.length,
        state: 'InProgress',
        bytesTransferred: Math.floor(bytes.length / 2),
        percentComplete: 50,
        placeInQueue: null,
        exception: null,
      },
    ];
    await advanceSoulseekDownload(ctx, id);
    const mid = await downloadRow(id);
    expect(mid.status).toBe('downloading');
    expect(Number(mid.bytes_transferred)).toBe(Math.floor(bytes.length / 2));
    expect(Number(mid.progress)).toBeGreaterThan(0);

    await seedCompletedTransfer(id, bytes, batchId, '01 Xtal.flac');
    await advanceSoulseekDownload(ctx, id);
    const importing = await downloadRow(id);
    expect(importing.status).toBe('importing');
    expect(importing.upload_id).toBeTruthy();
    expect(importing.import_id).toBeTruthy();
    expect(importing.warnings).toEqual([]);
    expect(enqueued).toContainEqual({
      queue: 'import.upload',
      data: { importId: importing.import_id, uploadId: importing.upload_id },
    });

    // Still importing until the import job completes.
    await advanceSoulseekDownload(ctx, id);
    expect((await downloadRow(id)).status).toBe('importing');

    await importUpload(ctx, importing.import_id as string, importing.upload_id as string, 0, 3);
    await advanceSoulseekDownload(ctx, id);
    const succeeded = await downloadRow(id);
    expect(succeeded.status).toBe('succeeded');
    expect(Number(succeeded.progress)).toBe(100);
    expect(succeeded.track_id).toBeTruthy();
    expect(succeeded.already_in_library).toBe(false);
    expect(succeeded.finished_at).not.toBeNull();
    const tracks = await sql<{ title: string; sha256: string }[]>`
      SELECT title, sha256 FROM tracks WHERE id = ${succeeded.track_id as string}
    `;
    expect(tracks).toHaveLength(1);
    const libraryFile = await stat(join(ctx.libraryRoot, (await sql<{ file_path: string }[]>`
      SELECT file_path FROM tracks WHERE id = ${succeeded.track_id as string}
    `)[0]!.file_path));
    expect(libraryFile.isFile()).toBe(true);
  });

  it('succeeds with alreadyInLibrary when the downloaded bytes match an existing track', async () => {
    const bytes = await fullBandFlac();
    const first = await seedDownload({ displayFilename: '01 Xtal.flac', extension: 'flac', sizeBytes: bytes.length });
    await advanceSoulseekDownload(ctx, first);
    const firstBatch = fake.enqueueInputs[0]!.batchId;
    await seedCompletedTransfer(first, bytes, firstBatch, '01 Xtal.flac');
    await advanceSoulseekDownload(ctx, first);
    const importing = await downloadRow(first);
    await importUpload(ctx, importing.import_id as string, importing.upload_id as string, 0, 3);
    await advanceSoulseekDownload(ctx, first);
    const trackId = (await downloadRow(first)).track_id as string;

    const second = await seedDownload({ displayFilename: 'copy.flac', extension: 'flac', sizeBytes: bytes.length });
    await advanceSoulseekDownload(ctx, second);
    const secondBatch = fake.enqueueInputs[1]!.batchId;
    await seedCompletedTransfer(second, bytes, secondBatch, 'copy.flac');
    await advanceSoulseekDownload(ctx, second);
    const duplicate = await downloadRow(second);
    expect(duplicate.status).toBe('succeeded');
    expect(duplicate.already_in_library).toBe(true);
    expect(duplicate.track_id).toBe(trackId);
    expect(enqueued.filter((job) => job.queue === 'import.upload')).toHaveLength(1);
    const count = await sql<{ count: number }[]>`SELECT count(*)::int AS count FROM tracks`;
    expect(count[0]?.count).toBe(1);
  });

  it('holds a suspected lossy file for confirmation and imports it only after confirmation', async () => {
    const bytes = await lowPassedFlac();
    const id = await seedDownload({ displayFilename: '01 Fake Lossless.flac', extension: 'flac', sizeBytes: bytes.length });
    await advanceSoulseekDownload(ctx, id);
    const batchId = fake.enqueueInputs[0]!.batchId;
    await seedCompletedTransfer(id, bytes, batchId, '01 Fake Lossless.flac');
    await advanceSoulseekDownload(ctx, id);

    const flagged = await downloadRow(id);
    expect(flagged.status).toBe('awaiting_confirmation');
    expect(flagged.confirmed_at).toBeNull();
    expect(flagged.upload_id).toBeNull();
    const warnings = flagged.warnings as { code: string; message: string; detectedCutoffHz: number }[];
    expect(warnings).toHaveLength(1);
    expect(warnings[0]!.code).toBe('suspected_lossy_source');
    expect(warnings[0]!.detectedCutoffHz).toBeLessThan(20_000);
    expect(enqueued.filter((job) => job.queue === 'import.upload')).toHaveLength(0);

    // A repeat sweep leaves it untouched while the user decides.
    await advanceSoulseekDownload(ctx, id);
    expect((await downloadRow(id)).status).toBe('awaiting_confirmation');

    // Confirmation is the API's state change; the worker then stages the import without
    // re-running the detector.
    await sql`
      UPDATE soulseek_downloads SET status = 'importing', confirmed_at = now(), updated_at = now()
      WHERE id = ${id}
    `;
    await advanceSoulseekDownload(ctx, id);
    const importing = await downloadRow(id);
    expect(importing.status).toBe('importing');
    expect(importing.upload_id).toBeTruthy();
    expect(importing.warnings).toHaveLength(1);
    await importUpload(ctx, importing.import_id as string, importing.upload_id as string, 0, 3);
    await advanceSoulseekDownload(ctx, id);
    expect((await downloadRow(id)).status).toBe('succeeded');
  });

  it('expires an unconfirmed flagged download after 48 hours and removes its staged bytes', async () => {
    const id = await seedDownload({
      displayFilename: 'old.flac',
      extension: 'flac',
      sizeBytes: 10,
      status: 'awaiting_confirmation',
      updatedAtSql: "now() - interval '49 hours'",
    });
    const stage = join(dataDir, 'soulseek', 'staged', id);
    await mkdir(stage, { recursive: true });
    await writeFile(join(stage, 'source.flac'), Buffer.from('staged'));
    await advanceSoulseekDownload(ctx, id);
    const row = await downloadRow(id);
    expect(row.status).toBe('failed');
    expect(row.error_code).toBe('confirmation_expired');
    await expect(stat(join(stage, 'source.flac'))).rejects.toThrow();
  });

  it('fails a size mismatch without importing anything', async () => {
    const bytes = await fullBandFlac();
    const id = await seedDownload({ displayFilename: '01 Xtal.flac', extension: 'flac', sizeBytes: bytes.length + 1 });
    await advanceSoulseekDownload(ctx, id);
    const batchId = fake.enqueueInputs[0]!.batchId;
    await seedCompletedTransfer(id, bytes, batchId, '01 Xtal.flac');
    await advanceSoulseekDownload(ctx, id);
    const row = await downloadRow(id);
    expect(row.status).toBe('failed');
    expect(row.error_code).toBe('size_mismatch');
    const tracks = await sql<{ count: number }[]>`SELECT count(*)::int AS count FROM tracks`;
    expect(tracks[0]?.count).toBe(0);
  });

  it('fails damaged bytes with file_damaged and leaves no track or staged file', async () => {
    const bytes = Buffer.concat([Buffer.from('ID3'), Buffer.alloc(4096, 0x55)]);
    const id = await seedDownload({ displayFilename: 'broken.mp3', extension: 'mp3', sizeBytes: bytes.length });
    await advanceSoulseekDownload(ctx, id);
    const batchId = fake.enqueueInputs[0]!.batchId;
    await seedCompletedTransfer(id, bytes, batchId, 'broken.mp3');
    await advanceSoulseekDownload(ctx, id);
    const row = await downloadRow(id);
    expect(row.status).toBe('failed');
    expect(row.error_code).toBe('file_damaged');
    expect(row.upload_id).toBeNull();
    const tracks = await sql<{ count: number }[]>`SELECT count(*)::int AS count FROM tracks`;
    expect(tracks[0]?.count).toBe(0);
    await expect(stat(join(dataDir, 'soulseek', 'staged', id))).rejects.toThrow();
  });

  it('stays queued while slskd is unavailable and maps a rejected peer to download_failed', async () => {
    const id = await seedDownload({ displayFilename: 'a.flac', extension: 'flac', sizeBytes: 10 });
    fake.enqueueOutcome = 'unavailable';
    await advanceSoulseekDownload(ctx, id);
    expect((await downloadRow(id)).status).toBe('queued');

    fake.enqueueOutcome = 'offline';
    await advanceSoulseekDownload(ctx, id);
    const failed = await downloadRow(id);
    expect(failed.status).toBe('failed');
    expect(failed.error_code).toBe('download_failed');
    expect(failed.error_message).toBe('The peer is offline.');
  });

  it('treats an enqueue 409 duplicate as accepted instead of failing before the transfer is visible', async () => {
    const id = await seedDownload({ displayFilename: 'a.flac', extension: 'flac', sizeBytes: 10 });
    await advanceSoulseekDownload(ctx, id);
    const batchId = fake.enqueueInputs[0]!.batchId;
    await sql`UPDATE soulseek_downloads SET status = 'queued' WHERE id = ${id}`;
    fake.enqueueOutcome = 'duplicate';
    enqueued.length = 0;

    await advanceSoulseekDownload(ctx, id);
    expect((await downloadRow(id)).status).toBe('downloading');

    // The companion's transfer rows become visible on a later sweep, not the 409 response.
    fake.enqueueOutcome = 'ok';
    fake.transfers = [
      {
        id: uuidv7(),
        batchId,
        username: 'peer_one',
        filename: 'Music\\Album\\a.flac',
        size: 10,
        state: 'Completed, TimedOut',
        bytesTransferred: 0,
        percentComplete: 0,
        placeInQueue: null,
        exception: null,
      },
    ];
    await advanceSoulseekDownload(ctx, id);
    expect((await downloadRow(id)).status).toBe('failed');
  });

  it('maps a failed transfer state to download_failed', async () => {
    const id = await seedDownload({ displayFilename: 'a.flac', extension: 'flac', sizeBytes: 10 });
    await advanceSoulseekDownload(ctx, id);
    const batchId = fake.enqueueInputs[0]!.batchId;
    fake.transfers = [
      {
        id: uuidv7(),
        batchId,
        username: 'peer_one',
        filename: 'Music\\Album\\a.flac',
        size: 10,
        state: 'Completed, TimedOut',
        bytesTransferred: 0,
        percentComplete: 0,
        placeInQueue: null,
        exception: null,
      },
    ];
    await advanceSoulseekDownload(ctx, id);
    const row = await downloadRow(id);
    expect(row.status).toBe('failed');
    expect(row.error_code).toBe('download_failed');
    expect(row.error_message).toBe('The download timed out.');
  });
});
