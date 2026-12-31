/**
 * On-demand lyrics fetch against real Postgres with a fake provider chain (no network): the
 * `lyrics.fetch` handler stores the cached row from the track's stored title, credited artist and
 * duration, records `not_found` / `unavailable` attempts, finishes or retries accordingly, and
 * writes nothing when the track disappears mid-lookup. Deleting a track cascades to its cache and
 * attempt rows. ADR-0032.
 */
import { mkdir, rm } from 'node:fs/promises';
import { join } from 'node:path';
import type { PgBoss } from 'pg-boss';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { QUEUES, uuidv7, type Sql } from '@berrydisco/db';
import {
  LyricsNotFoundError,
  LyricsUnavailableError,
  type LyricsFetcher,
  type LyricsResult,
  type LyricsSourceTrack,
} from '@berrydisco/lyrics';
import {
  makeTestConfig,
  openTestDatabase,
  resetDatabase,
  seedAdmin,
} from '@berrydisco/test-utils';
import type { WorkerContext } from '../../src/import.js';
import { processLyricsJob } from '../../src/lyrics.js';
import { registerQueues } from '../../src/runtime.js';

// The lyrics pipeline must never reach the network in tests: any accidental use of the production
// DNS lookup or HTTPS transport fails loudly instead of dialling out.
const network = vi.hoisted(() => ({
  dnsLookup: vi.fn(async () => {
    throw new Error('unexpected_test_network_dns');
  }),
  request: vi.fn(() => {
    throw new Error('unexpected_test_network_https');
  }),
}));
vi.mock('node:dns/promises', () => ({ lookup: network.dnsLookup }));
vi.mock('node:https', () => ({ request: network.request }));

const silentLogger = { info: () => undefined, warn: () => undefined, error: () => undefined };
const FETCHED_AT = '2026-12-31T10:00:00.000Z';

const syncedResult: LyricsResult = {
  source: 'lrclib',
  providerId: 19080,
  instrumental: false,
  plainLyrics: 'Is this the real life?\nIs this just fantasy?',
  syncedLyrics: '[00:00.05] Is this the real life?\n[00:06.51] Is this just fantasy?',
};

let sql: Sql;
let ctx: WorkerContext;
let dataDir: string;
let cleanupDataDir: () => Promise<void>;

interface Seeded {
  artistId: string;
  albumId: string;
  trackId: string;
}

async function seedTrack(title = 'Xtal', creditPerformer = true): Promise<Seeded> {
  const artistId = uuidv7();
  const performerId = uuidv7();
  const albumId = uuidv7();
  const trackId = uuidv7();
  await sql`INSERT INTO artists (id, name, name_key, sort_name) VALUES (${artistId}, 'Aphex Twin', 'aphex twin', 'Aphex Twin')`;
  if (creditPerformer) {
    await sql`
      INSERT INTO artists (id, name, name_key, sort_name)
      VALUES (${performerId}, 'Richard D. James', 'richard d. james', 'Richard D. James')
    `;
  }
  await sql`
    INSERT INTO albums (id, album_artist_id, title, title_key)
    VALUES (${albumId}, ${artistId}, 'Selected Ambient Works 85-92', 'selected ambient works 85-92')
  `;
  const key = title.toLowerCase();
  await sql`
    INSERT INTO tracks (
      id, album_id, title, title_key, duration_ms, codec, container, bitrate_mode,
      metadata_confidence, file_path, sha256, file_size
    ) VALUES (
      ${trackId}, ${albumId}, ${title}, ${key}, 293000, 'flac', 'flac', 'lossless',
      'high', ${`${trackId}.flac`}, ${`sha-${trackId}`}, 1000
    )
  `;
  if (creditPerformer) {
    await sql`
      INSERT INTO track_artists (track_id, artist_id, position) VALUES (${trackId}, ${performerId}, 0)
    `;
  }
  return { artistId, albumId, trackId };
}

function fakeFetcher(result: LyricsResult = syncedResult): {
  fetcher: LyricsFetcher;
  calls: LyricsSourceTrack[];
} {
  const calls: LyricsSourceTrack[] = [];
  return {
    calls,
    fetcher: {
      async lookup(track) {
        calls.push(track);
        return result;
      },
    },
  };
}

async function attemptOutcomes(trackId: string): Promise<string[]> {
  const rows = await sql<{ outcome: string }[]>`
    SELECT outcome FROM track_lyrics_attempts WHERE track_id = ${trackId}
  `;
  return rows.map((row) => row.outcome);
}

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
  await mkdir(ctx.derivedRoot, { recursive: true });
  await mkdir(ctx.inboxRoot, { recursive: true });
});

afterAll(async () => {
  await sql.end({ timeout: 5 });
  await cleanupDataDir();
});

beforeEach(async () => {
  await resetDatabase(sql);
  await seedAdmin(sql, ctx.config);
  network.dnsLookup.mockClear();
  network.request.mockClear();
  await rm(ctx.libraryRoot, { recursive: true, force: true });
  await rm(ctx.inboxRoot, { recursive: true, force: true });
  await mkdir(ctx.libraryRoot, { recursive: true });
  await mkdir(ctx.inboxRoot, { recursive: true });
});

function fakeJob(data: object, id = 'job-1'): never {
  return { id, data, retryCount: 0, signal: new AbortController().signal } as never;
}

describe('lyrics.fetch handler', () => {
  it('stores the cached row from the stored names and clears a previous attempt', async () => {
    const { trackId } = await seedTrack('Xtal', true);
    await sql`
      INSERT INTO track_lyrics_attempts (track_id, outcome) VALUES (${trackId}, 'not_found')
    `;
    const fake = fakeFetcher();
    const outcome = await processLyricsJob(ctx, { trackId }, {
      fetcher: fake.fetcher,
      now: () => new Date(FETCHED_AT),
    });
    expect(outcome).toBe('stored');
    expect(fake.calls).toEqual([
      { title: 'Xtal', artist: 'Richard D. James', durationMs: 293_000 },
    ]);
    const rows = await sql<
      {
        source: string;
        provider_id: number;
        instrumental: boolean;
        plain_lyrics: string;
        synced_lyrics: string;
        fetched_at: Date;
      }[]
    >`
      SELECT source, provider_id, instrumental, plain_lyrics, synced_lyrics, fetched_at
      FROM track_lyrics WHERE track_id = ${trackId}
    `;
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({
      source: 'lrclib',
      provider_id: 19080,
      instrumental: false,
      plain_lyrics: syncedResult.plainLyrics,
      synced_lyrics: syncedResult.syncedLyrics,
    });
    expect(rows[0]!.fetched_at.toISOString()).toBe(FETCHED_AT);
    expect(await attemptOutcomes(trackId)).toEqual([]);
  });

  it('falls back to the album artist when the track has no credited performer', async () => {
    const { trackId } = await seedTrack('Tha', false);
    const fake = fakeFetcher();

    await processLyricsJob(ctx, { trackId }, { fetcher: fake.fetcher });

    expect(fake.calls).toEqual([{ title: 'Tha', artist: 'Aphex Twin', durationMs: 293_000 }]);
  });

  it('skips a cached track without calling the providers and clears a stale attempt', async () => {
    const { trackId } = await seedTrack();
    await processLyricsJob(ctx, { trackId }, { fetcher: fakeFetcher().fetcher });
    await sql`
      INSERT INTO track_lyrics_attempts (track_id, outcome) VALUES (${trackId}, 'unavailable')
    `;
    const fake = fakeFetcher();
    const outcome = await processLyricsJob(ctx, { trackId }, { fetcher: fake.fetcher });
    expect(outcome).toBe('skipped-cached');
    expect(fake.calls).toEqual([]);
    expect(await attemptOutcomes(trackId)).toEqual([]);
  });

  it('records a not_found attempt and completes without a cache row', async () => {
    const { trackId } = await seedTrack();
    const fetcher: LyricsFetcher = {
      async lookup() {
        throw new LyricsNotFoundError();
      },
    };
    const outcome = await processLyricsJob(ctx, { trackId }, {
      fetcher,
      now: () => new Date(FETCHED_AT),
    });
    expect(outcome).toBe('not_found');
    expect(await attemptOutcomes(trackId)).toEqual(['not_found']);
    expect(await sql`SELECT 1 FROM track_lyrics WHERE track_id = ${trackId}`).toHaveLength(0);
  });

  it('records an unavailable attempt and throws so pg-boss retries', async () => {
    const { trackId } = await seedTrack();
    const fetcher: LyricsFetcher = {
      async lookup() {
        throw new LyricsUnavailableError('http_error');
      },
    };
    await expect(processLyricsJob(ctx, { trackId }, { fetcher })).rejects.toMatchObject({
      name: 'LyricsUnavailableError',
      reason: 'http_error',
    });
    expect(await attemptOutcomes(trackId)).toEqual(['unavailable']);
    expect(await sql`SELECT 1 FROM track_lyrics WHERE track_id = ${trackId}`).toHaveLength(0);
  });

  it('finishes missing-track for an unknown track and clears any attempt', async () => {
    const trackId = uuidv7();
    const fake = fakeFetcher();
    expect(await processLyricsJob(ctx, { trackId }, { fetcher: fake.fetcher })).toBe(
      'missing-track',
    );
    expect(fake.calls).toEqual([]);
  });

  it('writes no orphan row when the track is deleted while the lookup is in flight', async () => {
    const { trackId } = await seedTrack();
    const fetcher: LyricsFetcher = {
      async lookup() {
        await sql`DELETE FROM tracks WHERE id = ${trackId}`;
        return syncedResult;
      },
    };
    expect(await processLyricsJob(ctx, { trackId }, { fetcher })).toBe('missing-track');
    expect(await sql`SELECT 1 FROM track_lyrics WHERE track_id = ${trackId}`).toHaveLength(0);
  });

  it('cascades lyrics and attempt rows when the track is deleted', async () => {
    const { trackId } = await seedTrack();
    await processLyricsJob(ctx, { trackId }, { fetcher: fakeFetcher().fetcher });
    await sql`
      INSERT INTO track_lyrics_attempts (track_id, outcome) VALUES (${trackId}, 'unavailable')
    `;
    await sql`DELETE FROM tracks WHERE id = ${trackId}`;
    expect(await sql`SELECT 1 FROM track_lyrics WHERE track_id = ${trackId}`).toHaveLength(0);
    expect(await attemptOutcomes(trackId)).toEqual([]);
  });

  it('is registered on the lyrics.fetch queue when lyrics are enabled', async () => {
    const handlers = new Map<string, (jobs: unknown[]) => Promise<unknown>>();
    const boss = {
      work: async (name: string, _options: unknown, handler: (jobs: unknown[]) => Promise<unknown>) => {
        handlers.set(name, handler);
      },
      send: async () => 'job-id',
      offWork: async () => undefined,
    } as unknown as PgBoss;
    await registerQueues(boss, ctx, 1);
    const handler = handlers.get(QUEUES.lyricsFetch);
    expect(handler).toBeDefined();

    // A missing track finishes without any outbound request (the network mocks would throw).
    await expect(handler!([fakeJob({ trackId: uuidv7() })])).resolves.toBeUndefined();
    expect(network.dnsLookup).not.toHaveBeenCalled();
    expect(network.request).not.toHaveBeenCalled();
  });
});
