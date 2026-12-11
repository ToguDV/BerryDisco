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
  scale: string | null;
  analyzer_version: string;
  bpm: number | null;
  key: string | null;
  energy: number | null;
  valence: number | null;
  loudness: number | null;
  danceability: number | null;
  embedding: number[] | null;
  source: string;
  attempts: number;
  error: string | null;
}

async function featureRow(trackId: string): Promise<FeatureRow | undefined> {
  const rows = await sql<FeatureRow[]>`
    SELECT status, scale, analyzer_version, bpm, key, energy, valence, loudness, danceability, embedding, source, attempts, error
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
    // Pin essentia here too (the unit suite pins it against a synthetic signal): if the WASM
    // analyser silently degrades to the fallback, this integration row must fail, not adapt.
    expect(row?.source).toBe('essentia');
    expect(outcome).toEqual({ outcome: 'done', source: 'essentia' });
  });

  it('analyses only the configured window of the decoded signal, and records it in the version', async () => {
    const trackId = await seedTrack('Window Track');
    let analysedLength = 0;
    // 120 s decoded; the default configured window is 60 s (ANALYSIS_WINDOW_SECONDS).
    const decoded = new Float32Array(120 * ANALYSIS_SAMPLE_RATE).fill(0.1);
    const outcome = await analyzeTrack(ctx, trackId, 0, 3, {
      decode: async () => decoded,
      analyze: async (samples) => {
        analysedLength = samples.length;
        return fallbackFeatures(samples, ANALYSIS_SAMPLE_RATE);
      },
    });
    expect(outcome.outcome).toBe('done');
    expect(analysedLength).toBe(60 * ANALYSIS_SAMPLE_RATE);
    const versions = await sql<{ analyzer_version: string }[]>`
      SELECT analyzer_version FROM track_features WHERE track_id = ${trackId}
    `;
    expect(versions[0]?.analyzer_version).toContain('+window60s');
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

  it('re-analyses a done row summarised under a different window, via sweep and consumer', async () => {
    const trackId = await seedTrack('Rewindow Track');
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

    // Same configured window (60 s): the sweep stays away and the consumer no-ops.
    const sameSender = recordingSender();
    await enqueueMissingFeatures(sameSender.sender, ctx);
    expect(sameSender.sent).not.toContain(trackId);
    expect((await analyzeTrack(ctx, trackId, 0, 3, counting)).outcome).toBe('skipped-done');
    expect(calls).toBe(1);

    // A different configured window: the sweep re-enqueues the mismatched done row and the
    // consumer recomputes it instead of skipping on `done` (ADR-0012 amendment, F3).
    const rewindowedCtx: WorkerContext = {
      ...ctx,
      config: { ...ctx.config, analysisWindowSeconds: 30, ANALYSIS_WINDOW_SECONDS: 30 },
    };
    const rewindowed = recordingSender();
    const sweep = await enqueueMissingFeatures(rewindowed.sender, rewindowedCtx);
    expect(rewindowed.sent).toContain(trackId);
    expect(sweep.enqueued).toBe(1);

    const second = await analyzeTrack(rewindowedCtx, trackId, 0, 3, counting);
    expect(second.outcome).toBe('done');
    expect(calls).toBe(2);
    const versions = await sql<{ analyzer_version: string }[]>`
      SELECT analyzer_version FROM track_features WHERE track_id = ${trackId}
    `;
    expect(versions[0]?.analyzer_version).toContain('+window30s');
    expect(versions[0]?.analyzer_version).not.toContain('+window60s');

    // And once re-analysed at 30 s, a 30 s sweep no longer re-enqueues it.
    const after = recordingSender();
    await enqueueMissingFeatures(after.sender, rewindowedCtx);
    expect(after.sent).not.toContain(trackId);
  });

  it('clears the previous features and source when a re-analysis exhausts (F2)', async () => {
    const trackId = await seedTrack('Fail After Done Track');
    const first = await analyzeTrack(ctx, trackId, 0, 3, {
      analyze: async (samples) => fallbackFeatures(samples, ANALYSIS_SAMPLE_RATE),
    });
    expect(first.outcome).toBe('done');
    const done = await featureRow(trackId);
    expect(done?.source).toBe('signal-fallback');
    expect(done?.analyzer_version).toContain('+window60s');
    expect(done?.bpm).not.toBeNull();
    expect(done?.embedding).toHaveLength(512);

    // Re-analysis under a different window exhausts its retries: the terminal
    // `failed` upsert must not keep the old window's features, source or version.
    const rewindowedCtx: WorkerContext = {
      ...ctx,
      config: { ...ctx.config, analysisWindowSeconds: 30, ANALYSIS_WINDOW_SECONDS: 30 },
    };
    const outcome = await analyzeTrack(rewindowedCtx, trackId, 99, 3, {
      decode: async () => {
        throw new Error('synthetic decode failure');
      },
    });
    expect(outcome.outcome).toBe('failed');
    const row = await featureRow(trackId);
    expect(row?.status).toBe('failed');
    expect(row?.source).toBe('none');
    expect(row?.analyzer_version).toBe('none');
    expect(row?.bpm).toBeNull();
    expect(row?.key).toBeNull();
    expect(row?.scale).toBeNull();
    expect(row?.energy).toBeNull();
    expect(row?.valence).toBeNull();
    expect(row?.loudness).toBeNull();
    expect(row?.danceability).toBeNull();
    expect(row?.embedding).toBeNull();
    expect(row?.error).toContain('synthetic decode failure');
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
    const retryableId = await seedTrack('Stats Retryable');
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
    // One exhausted pg-boss round writes a retryable `failed` row (attempts = 1 < 3): stats
    // must count it as pending, not failed, until the attempts are actually exhausted.
    const retryable = await analyzeTrack(ctx, retryableId, 99, 3, {
      decode: async () => {
        throw new Error('synthetic decode failure');
      },
    });
    expect(retryable).toEqual({ outcome: 'failed', attempts: 1 });
    expect((await featureRow(retryableId))?.source).toBe('none');

    const stats = await statsForServer(sql);
    expect(stats.trackCount).toBe(4);
    expect(stats.featuresAnalyzedCount).toBe(1);
    expect(stats.featuresFailedCount).toBe(1);
    // The no-row track plus the retryable failure.
    expect(stats.featuresPendingCount).toBe(2);
    expect(
      stats.featuresAnalyzedCount + stats.featuresFailedCount + stats.featuresPendingCount,
    ).toBe(stats.trackCount);
  });

  it('pages the backfill sweep until the backlog is enqueued, bounded per run', async () => {
    await seedTrack('Sweep One');
    await seedTrack('Sweep Two');
    await seedTrack('Sweep Three');

    const { sender, sent } = recordingSender();
    // Page size 1 forces three pages for three tracks: a single-page sweep would stop at 1.
    const sweep = await enqueueMissingFeatures(sender, ctx, 1);
    expect(sweep.enqueued).toBe(3);
    expect(sent).toHaveLength(3);

    const bounded = recordingSender();
    const capped = await enqueueMissingFeatures(bounded.sender, ctx, 1, 2);
    expect(capped.enqueued).toBe(2);
    expect(bounded.sent).toHaveLength(2);
  });

  it('fails a corrupt file instead of leaving the job in flight', async () => {
    const trackId = await seedTrack('Corrupt Track');
    await writeFile(
      join(ctx.libraryRoot, 'Corrupt Track.flac'),
      Buffer.from('this is not a FLAC stream'.repeat(64)),
    );

    // A retryable round rejects, which hands the job back to pg-boss instead of blocking the
    // batchSize 1 consumer on a child that never exits (SECURITY §6.5 applies to this spawn).
    const startedAt = Date.now();
    await expect(analyzeTrack(ctx, trackId, 0, 3)).rejects.toThrow(/ffmpeg failed to decode/);
    expect(Date.now() - startedAt).toBeLessThan(15_000);
    // The attempt is retryable, so it leaves no row: the sweep re-enqueues it.
    expect(await featureRow(trackId)).toBeUndefined();

    // The exhausted round records the terminal failure with ffmpeg's own reason.
    const outcome = await analyzeTrack(ctx, trackId, 99, 3);
    expect(outcome).toMatchObject({ outcome: 'failed' });
    const row = await featureRow(trackId);
    expect(row?.status).toBe('failed');
    expect(row?.source).toBe('none');
    expect(row?.error).toMatch(/ffmpeg failed to decode/);
  });

  it('decodes with the ffmpeg binary from config, not from PATH or a side env var', async () => {
    const trackId = await seedTrack('Bad Ffmpeg Track');
    const badCtx: WorkerContext = {
      ...ctx,
      config: { ...ctx.config, ffmpegPath: '/nonexistent/berrydisco-ffmpeg' },
    };

    const outcome = await analyzeTrack(badCtx, trackId, 99, 3);

    expect(outcome).toEqual({ outcome: 'failed', attempts: 1 });
    const row = await featureRow(trackId);
    expect(row?.status).toBe('failed');
    expect(row?.source).toBe('none');
  });
});
