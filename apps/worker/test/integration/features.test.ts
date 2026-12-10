/**
 * M4 audio analysis against real Postgres (and the real ffmpeg + essentia.js stack):
 * a small fixture produces a complete `track_features` row, the backfill sweep resumes after
 * a simulated restart without recomputing finished tracks, exhausted failures stop being
 * enqueued, and `/server/stats` reports the progress counters.
 */
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { createSql, uuidv7, type Sql } from '@berrydisco/db';
import {
  fixture,
  makeTestConfig,
  openTestDatabase,
  resetDatabase,
  seedAdmin,
  TEST_DATABASE_URL,
} from '@berrydisco/test-utils';
import { statsForServer } from '../../../api/src/repositories/play-events.js';
import {
  analyzeTrack,
  enqueueMissingFeatures,
  FEATURES_MAX_ATTEMPTS,
  type FeatureJobSender,
} from '../../src/features/analyze.js';
import { ANALYSIS_SAMPLE_RATE, fallbackFeatures } from '../../src/features/signal.js';
import type { WorkerContext } from '../../src/import.js';

const silentLogger = {
  info: () => undefined,
  warn: () => undefined,
  error: () => undefined,
};

/**
 * This suite owns a dedicated database rather than sharing `berrydisco_test`: its analysis
 * jobs run for hundreds of milliseconds between SELECT and INSERT, and any other suite
 * truncating the shared database mid-flight turns that window into an FK violation (observed
 * locally while parallel worktrees shared the test Postgres; CI is sequential either way).
 */
const FEATURES_TEST_DATABASE = 'berrydisco_features_test';

async function openFeaturesDatabase(): Promise<Sql> {
  const adminUrl = new URL(TEST_DATABASE_URL);
  adminUrl.pathname = '/postgres';
  const admin = createSql(adminUrl.toString(), { max: 1, applicationName: 'berrydisco-tests' });
  try {
    const existing = await admin<{ exists: boolean }[]>`
      SELECT EXISTS (SELECT 1 FROM pg_database WHERE datname = ${FEATURES_TEST_DATABASE}) AS exists
    `;
    if (!existing[0]?.exists) {
      await admin.unsafe(`CREATE DATABASE ${FEATURES_TEST_DATABASE}`);
    }
  } finally {
    await admin.end({ timeout: 5 });
  }
  const url = new URL(TEST_DATABASE_URL);
  url.pathname = `/${FEATURES_TEST_DATABASE}`;
  return openTestDatabase(url.toString());
}

let sql: Sql;
let ctx: WorkerContext;
let cleanupDataDir: () => Promise<void>;

beforeAll(async () => {
  const testConfig = await makeTestConfig();
  cleanupDataDir = testConfig.cleanup;
  sql = await openFeaturesDatabase();
  ctx = {
    sql,
    config: testConfig.config,
    libraryRoot: join(testConfig.dataDir, 'library'),
    derivedRoot: join(testConfig.dataDir, 'derived'),
    inboxRoot: join(testConfig.dataDir, 'inbox'),
    logger: silentLogger,
  };
  await mkdir(ctx.libraryRoot, { recursive: true });
});

afterAll(async () => {
  await sql.end({ timeout: 5 });
  await cleanupDataDir();
});

beforeEach(async () => {
  await resetDatabase(sql);
  await seedAdmin(sql, ctx.config);
});

/** One artist/album/track with the fixture bytes at its library path. Explicit columns only. */
async function seedTrack(title: string): Promise<string> {
  const trackId = uuidv7();
  const relativePath = `${title}.flac`;
  await writeFile(join(ctx.libraryRoot, relativePath), await readFile(fixture('01-test-track.flac')));
  const artistId = uuidv7();
  const albumId = uuidv7();
  await sql`
    INSERT INTO artists (id, name, name_key, sort_name)
    VALUES (${artistId}, ${`Artist ${title}`}, ${`artist ${title}`.toLowerCase()}, ${title})
  `;
  await sql`
    INSERT INTO albums (id, album_artist_id, title, title_key)
    VALUES (${albumId}, ${artistId}, ${`Album ${title}`}, ${`album ${title}`.toLowerCase()})
  `;
  await sql`
    INSERT INTO tracks (
      id, album_id, title, title_key, codec, container, bitrate_mode,
      metadata_confidence, file_path, sha256, file_size
    ) VALUES (
      ${trackId}, ${albumId}, ${title}, ${title.toLowerCase()}, 'flac', 'flac', 'constant',
      'high', ${relativePath}, ${`${trackId.replaceAll('-', '')}00000000000000000000000000000000`.slice(0, 64)},
      12345
    )
  `;
  return trackId;
}

interface FeatureRow {
  status: string;
  bpm: number | null;
  key: string | null;
  energy: number | null;
  valence: number | null;
  loudness: number | null;
  danceability: number | null;
  embedding: number[] | null;
  source: string;
  attempts: number;
}

async function featureRow(trackId: string): Promise<FeatureRow | undefined> {
  const rows = await sql<FeatureRow[]>`
    SELECT status, bpm, key, energy, valence, loudness, danceability, embedding, source, attempts
    FROM track_features WHERE track_id = ${trackId}
  `;
  return rows[0];
}

function recordingSender(): { sender: FeatureJobSender; sent: string[] } {
  const sent: string[] = [];
  const sender: FeatureJobSender = {
    send: async (_name, data) => {
      sent.push(data.trackId);
      return 'job-id';
    },
  };
  return { sender, sent };
}

describe('features.analyze', () => {
  it('produces a complete feature row from the small fixture (real decode, real analyser)', async () => {
    const trackId = await seedTrack('Fixture Track');

    const outcome = await analyzeTrack(ctx, trackId, 0, 3);

    expect(outcome).toEqual({ outcome: 'done', source: expect.any(String) });
    const row = await featureRow(trackId);
    expect(row?.status).toBe('done');
    expect(row?.bpm).not.toBeNull();
    expect(row!.bpm!).toBeGreaterThan(0);
    expect(row?.key).not.toBeNull();
    expect(Number(row?.energy)).toBeGreaterThan(0);
    expect(row?.loudness).not.toBeNull();
    expect(row?.danceability).not.toBeNull();
    expect(row?.valence).not.toBeNull();
    expect(row!.valence!).toBeGreaterThanOrEqual(0);
    expect(row!.valence!).toBeLessThanOrEqual(1);
    expect(row?.embedding).toHaveLength(512);
    // essentia.js runs in this environment; wherever it cannot, the row must say fallback.
    expect(['essentia', 'signal-fallback']).toContain(row?.source);
  });

  it('resumes after a restart without recomputing finished tracks', async () => {
    const trackId = await seedTrack('Resume Track');
    let calls = 0;
    const counting = {
      analyze: async (samples: Float32Array) => {
        calls += 1;
        return fallbackFeatures(samples, ANALYSIS_SAMPLE_RATE);
      },
    };

    const first = await analyzeTrack(ctx, trackId, 0, 3, counting);
    expect(first.outcome).toBe('done');
    expect(calls).toBe(1);

    // Simulated restart: a fresh process would re-run the sweep and re-deliver the job.
    const second = await analyzeTrack(ctx, trackId, 0, 3, counting);
    expect(second).toEqual({ outcome: 'skipped-done' });
    expect(calls).toBe(1);

    const { sender, sent } = recordingSender();
    const sweep = await enqueueMissingFeatures(sender, ctx);
    expect(sweep.enqueued).toBe(0);
    expect(sent).not.toContain(trackId);
  });

  it('enqueues pending tracks at low priority and stops at exhausted attempts', async () => {
    const pendingId = await seedTrack('Pending Track');
    const doomedId = await seedTrack('Doomed Track');
    const failingDecode = {
      decode: async () => {
        throw new Error('synthetic decode failure');
      },
    };
    for (let attempt = 0; attempt < FEATURES_MAX_ATTEMPTS; attempt += 1) {
      const outcome = await analyzeTrack(ctx, doomedId, 99, 3, failingDecode);
      expect(outcome.outcome).toBe('failed');
    }
    const doomed = await featureRow(doomedId);
    expect(doomed?.status).toBe('failed');
    expect(doomed?.attempts).toBe(FEATURES_MAX_ATTEMPTS);

    const { sender, sent } = recordingSender();
    const sweep = await enqueueMissingFeatures(sender, ctx);
    expect(sent).toContain(pendingId);
    expect(sent).not.toContain(doomedId);
    expect(sweep.enqueued).toBe(1);
  });

  it('reports analysis progress in the server stats counters', async () => {
    const doneId = await seedTrack('Stats Done');
    const failedId = await seedTrack('Stats Failed');
    await seedTrack('Stats Pending');
    await analyzeTrack(ctx, doneId, 0, 3, {
      analyze: async (samples) => fallbackFeatures(samples, ANALYSIS_SAMPLE_RATE),
    });
    for (let attempt = 0; attempt < FEATURES_MAX_ATTEMPTS; attempt += 1) {
      await analyzeTrack(ctx, failedId, 99, 3, {
        decode: async () => {
          throw new Error('synthetic decode failure');
        },
      });
    }

    const stats = await statsForServer(sql);
    expect(stats.trackCount).toBe(3);
    expect(stats.featuresAnalyzedCount).toBe(1);
    expect(stats.featuresFailedCount).toBe(1);
    expect(stats.featuresPendingCount).toBe(1);
    expect(
      stats.featuresAnalyzedCount + stats.featuresFailedCount + stats.featuresPendingCount,
    ).toBe(stats.trackCount);
  });
});
