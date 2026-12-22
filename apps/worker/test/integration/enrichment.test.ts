/**
 * Background enrichment against real Postgres with a fake enricher (no network, no MusicBrainz):
 * the `enrichment.fetch` handler upserts the cache row, records `not_found` / `unavailable`
 * attempts and finishes or retries accordingly; the sweep selects only missing entities without a
 * fresh attempt, in deterministic id order and at low priority; `library.gc` clears orphan attempt
 * rows. ADR-0027.
 */
import { copyFile, mkdir, mkdtemp, readFile, rm, stat, utimes, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { PgBoss } from 'pg-boss';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import type {
  AlbumEnrichment,
  ArtistEnrichment,
  TrackEnrichment,
} from '@berrydisco/contracts';
import {
  EnrichmentNotFoundError,
  EnrichmentUnavailableError,
  albumCoverRelativePath,
  artistImageRelativePath,
  sha256Hex,
  type Enricher,
} from '@berrydisco/enrichment';
import { QUEUES, enabledQueues, startBoss, uuidv7, type Sql } from '@berrydisco/db';
import {
  fixture,
  makeTestConfig,
  openTestDatabase,
  resetDatabase,
  seedAdmin,
  TEST_DATABASE_URL,
} from '@berrydisco/test-utils';
import {
  enqueueMissingEnrichments,
  processEnrichmentJob,
  type EnrichmentJobData,
} from '../../src/enrichment.js';
import { runGc } from '../../src/gc.js';
import type { WorkerContext } from '../../src/import.js';
import { registerQueues, sweepMissingEnrichments } from '../../src/runtime.js';

// The automatic pipeline must never reach the network in tests: any accidental use of the
// production DNS lookup or HTTPS transport fails loudly instead of dialling out.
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
const FETCHED_AT = '2026-12-22T10:00:00.000Z';

let sql: Sql;
let ctx: WorkerContext;
let dataDir: string;
let cleanupDataDir: () => Promise<void>;

const artistEnrichment: ArtistEnrichment = {
  source: 'musicbrainz',
  musicbrainzId: 'f22942d8-1f0c-4c3d-9e2d-1a2b3c4d5e6f',
  name: 'Aphex Twin',
  sortName: 'Aphex Twin',
  type: 'Person',
  area: 'Cornwall',
  beginDate: '1971-08-18',
  endDate: null,
  disambiguation: null,
  tags: [],
  fetchedAt: FETCHED_AT,
};
const albumEnrichment: AlbumEnrichment = {
  source: 'musicbrainz',
  musicbrainzId: '3a6f2e1c-9b7d-4a5e-8c6f-0d1e2f3a4b5c',
  title: 'Selected Ambient Works 85-92',
  artistCredit: 'Aphex Twin',
  firstReleaseDate: '1992-02-12',
  primaryType: 'Album',
  secondaryTypes: [],
  tags: [],
  fetchedAt: FETCHED_AT,
};
const trackEnrichment: TrackEnrichment = {
  source: 'musicbrainz',
  musicbrainzId: '5c4b3a2d-1e0f-4a6b-9c8d-7e6f5a4b3c2d',
  title: 'Xtal',
  artistCredit: 'Aphex Twin',
  lengthMs: 293_000,
  firstReleaseDate: '1992-02-12',
  isrcs: [],
  tags: [],
  fetchedAt: FETCHED_AT,
};

function fakeEnricher(overrides: Partial<Enricher> = {}): Enricher {
  return {
    lookupArtist: async () => artistEnrichment,
    lookupAlbum: async () => albumEnrichment,
    lookupTrack: async () => trackEnrichment,
    ...overrides,
  };
}

interface Seeded {
  artistId: string;
  albumId: string;
  trackId: string;
}

async function seedEntity(name = 'Aphex Twin'): Promise<Seeded> {
  const artistId = uuidv7();
  const albumId = uuidv7();
  const trackId = uuidv7();
  await sql`INSERT INTO artists (id, name, name_key, sort_name) VALUES (${artistId}, ${name}, ${name.toLowerCase()}, ${name})`;
  await sql`
    INSERT INTO albums (id, album_artist_id, title, title_key)
    VALUES (${albumId}, ${artistId}, ${'Selected Ambient Works 85-92'}, 'selected ambient works 85-92')
  `;
  await sql`
    INSERT INTO tracks (
      id, album_id, title, title_key, codec, container, bitrate_mode,
      metadata_confidence, file_path, sha256, file_size
    ) VALUES (
      ${trackId}, ${albumId}, 'Xtal', 'xtal', 'flac', 'flac', 'lossless',
      'high', ${`${trackId}.flac`}, ${`sha-${trackId}`}, 1000
    )
  `;
  await sql`INSERT INTO track_artists (track_id, artist_id, position) VALUES (${trackId}, ${artistId}, 0)`;
  return { artistId, albumId, trackId };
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

interface CapturingBoss {
  boss: PgBoss;
  handlers: Map<string, (jobs: unknown[]) => Promise<unknown>>;
  sent: Array<{
    name: string;
    data: Record<string, unknown>;
    options?: Record<string, unknown>;
  }>;
}

function capturingBoss(): CapturingBoss {
  const handlers = new Map<string, (jobs: unknown[]) => Promise<unknown>>();
  const sent: CapturingBoss['sent'] = [];
  const boss = {
    work: async (
      name: string,
      _options: unknown,
      handler: (jobs: unknown[]) => Promise<unknown>,
    ) => {
      handlers.set(name, handler);
    },
    send: async (
      name: string,
      data: Record<string, unknown>,
      options?: Record<string, unknown>,
    ) => {
      sent.push({ name, data, options });
      return 'job-id';
    },
    offWork: async () => undefined,
  } as unknown as PgBoss;
  return { boss, handlers, sent };
}

function sweepJobs(sent: CapturingBoss['sent']): EnrichmentJobData[] {
  return sent
    .filter((call) => call.name === QUEUES.enrichmentFetch)
    .map((call) => call.data as unknown as EnrichmentJobData);
}

async function seedUpload(name = '01-test-track.flac'): Promise<{
  uploadId: string;
  importId: string;
}> {
  const bytes = await readFile(fixture(name));
  const uploadId = uuidv7();
  const importId = uuidv7();
  const dir = join(ctx.inboxRoot, uploadId);
  await mkdir(dir, { recursive: true });
  await writeFile(join(dir, '0.part'), bytes);
  await sql`
    INSERT INTO uploads (
      id, status, original_filename, declared_size, content_type, chunk_size, chunk_count,
      bytes_received, expires_at
    ) VALUES (
      ${uploadId}, 'complete', ${name}, ${bytes.length}, 'audio/flac', ${bytes.length}, 1,
      ${bytes.length}, now() + interval '2 hours'
    )
  `;
  await sql`INSERT INTO import_jobs (id, upload_id, status, progress) VALUES (${importId}, ${uploadId}, 'queued', 0)`;
  return { uploadId, importId };
}

function fakeJob(data: object, id = 'job-1'): never {
  return {
    id,
    data,
    retryCount: 0,
    signal: new AbortController().signal,
  } as never;
}

async function attempts(): Promise<
  { entity_type: string; entity_id: string; outcome: string }[]
> {
  return sql`
    SELECT entity_type, entity_id, outcome FROM metadata_enrichment_attempts
    ORDER BY entity_type, entity_id
  `;
}

describe('enrichment.fetch handler', () => {
  it('stores the cache row from stored names and clears a previous attempt', async () => {
    const { artistId, albumId, trackId } = await seedEntity();
    await sql`
      INSERT INTO metadata_enrichment_attempts (entity_type, entity_id, outcome)
      VALUES ('artist', ${artistId}, 'not_found')
    `;
    const seen: string[] = [];
    const enricher = fakeEnricher({
      lookupArtist: async ({ name }) => {
        seen.push(name);
        return artistEnrichment;
      },
      lookupAlbum: async ({ title, artist }) => {
        seen.push(`${title}|${artist}`);
        return albumEnrichment;
      },
      lookupTrack: async ({ title, artist }) => {
        seen.push(`${title}|${artist}`);
        return trackEnrichment;
      },
    });

    expect(
      await processEnrichmentJob(ctx, { entityType: 'artist', entityId: artistId }, { enricher }),
    ).toBe('stored');
    expect(
      await processEnrichmentJob(ctx, { entityType: 'album', entityId: albumId }, { enricher }),
    ).toBe('stored');
    expect(
      await processEnrichmentJob(ctx, { entityType: 'track', entityId: trackId }, { enricher }),
    ).toBe('stored');

    expect(seen).toEqual([
      'Aphex Twin',
      'Selected Ambient Works 85-92|Aphex Twin',
      'Xtal|Aphex Twin',
    ]);
    const rows = await sql<{ entity_type: string }[]>`
      SELECT entity_type FROM metadata_enrichments ORDER BY entity_type
    `;
    expect(rows.map((row) => row.entity_type)).toEqual(['album', 'artist', 'track']);
    expect(await attempts()).toEqual([]);
  });

  it('skips a cached entity without an outbound lookup', async () => {
    const { artistId } = await seedEntity();
    await processEnrichmentJob(
      ctx,
      { entityType: 'artist', entityId: artistId },
      { enricher: fakeEnricher() },
    );
    let called = false;
    const outcome = await processEnrichmentJob(
      ctx,
      { entityType: 'artist', entityId: artistId },
      {
        enricher: fakeEnricher({
          lookupArtist: async () => {
            called = true;
            return artistEnrichment;
          },
        }),
      },
    );
    expect(outcome).toBe('skipped-cached');
    expect(called).toBe(false);
  });

  it('records a not_found attempt and completes without throwing', async () => {
    const { artistId } = await seedEntity();
    const outcome = await processEnrichmentJob(
      ctx,
      { entityType: 'artist', entityId: artistId },
      {
        enricher: fakeEnricher({
          lookupArtist: async () => {
            throw new EnrichmentNotFoundError();
          },
        }),
      },
    );
    expect(outcome).toBe('not_found');
    expect(await attempts()).toEqual([
      { entity_type: 'artist', entity_id: artistId, outcome: 'not_found' },
    ]);
  });

  it('records an unavailable attempt and throws so pg-boss retries', async () => {
    const { trackId } = await seedEntity();
    await expect(
      processEnrichmentJob(
        ctx,
        { entityType: 'track', entityId: trackId },
        {
          enricher: fakeEnricher({
            lookupTrack: async () => {
              throw new EnrichmentUnavailableError('http_error');
            },
          }),
        },
      ),
    ).rejects.toBeInstanceOf(EnrichmentUnavailableError);
    expect(await attempts()).toEqual([
      { entity_type: 'track', entity_id: trackId, outcome: 'unavailable' },
    ]);
  });

  it('does not record an orphan attempt when the entity is deleted during a failed lookup', async () => {
    const { artistId, albumId, trackId } = await seedEntity('Deleted During Lookup');
    let signalStarted!: () => void;
    const started = new Promise<void>((resolve) => {
      signalStarted = resolve;
    });
    let release!: () => void;
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    const pending = processEnrichmentJob(
      ctx,
      { entityType: 'artist', entityId: artistId },
      {
        enricher: fakeEnricher({
          lookupArtist: async () => {
            signalStarted();
            await gate;
            throw new EnrichmentNotFoundError();
          },
        }),
      },
    );
    await started;
    await sql`DELETE FROM track_artists WHERE track_id = ${trackId}`;
    await sql`DELETE FROM tracks WHERE id = ${trackId}`;
    await sql`DELETE FROM albums WHERE id = ${albumId}`;
    await sql`DELETE FROM artists WHERE id = ${artistId}`;
    release();
    await expect(pending).resolves.toBe('not_found');
    expect(await attempts()).toEqual([]);
  });

  it('finishes quietly when the entity disappeared', async () => {
    const missing = uuidv7();
    const outcome = await processEnrichmentJob(
      ctx,
      { entityType: 'album', entityId: missing },
      { enricher: fakeEnricher() },
    );
    expect(outcome).toBe('missing-entity');
    expect(await attempts()).toEqual([]);
  });
});

describe('enqueueMissingEnrichments', () => {
  function recordingSender(): {
    sent: { data: EnrichmentJobData; options: Record<string, unknown> | undefined }[];
    send: (
      name: string,
      data: EnrichmentJobData,
      options?: Record<string, unknown>,
    ) => Promise<string>;
  } {
    const sent: { data: EnrichmentJobData; options: Record<string, unknown> | undefined }[] = [];
    return {
      sent,
      send: async (name, data, options) => {
        expect(name).toBe(QUEUES.enrichmentFetch);
        sent.push({ data, options });
        return 'job-id';
      },
    };
  }

  it('skips cached entities and fresh attempts, and selects stale attempts in id order', async () => {
    const cached = await seedEntity('Cached');
    const freshNotFound = await seedEntity('Fresh Not Found');
    const freshUnavailable = await seedEntity('Fresh Unavailable');
    const staleNotFound = await seedEntity('Stale Not Found');
    const staleUnavailable = await seedEntity('Stale Unavailable');

    await sql`
      INSERT INTO metadata_enrichments (entity_type, entity_id, source, musicbrainz_id, payload)
      VALUES ('artist', ${cached.artistId}, 'musicbrainz', '11111111-1111-8111-8111-111111111111', ${sql.json({})})
    `;
    await sql`
      INSERT INTO metadata_enrichment_attempts (entity_type, entity_id, outcome, attempted_at)
      VALUES
        ('artist', ${freshNotFound.artistId}, 'not_found', now()),
        ('artist', ${freshUnavailable.artistId}, 'unavailable', now()),
        ('artist', ${staleNotFound.artistId}, 'not_found', now() - interval '31 days'),
        ('artist', ${staleUnavailable.artistId}, 'unavailable', now() - interval '2 hours')
    `;

    const sender = recordingSender();
    const result = await enqueueMissingEnrichments(sender, ctx);
    // Five albums and five tracks are missing; two artists have no cache and a stale attempt.
    expect(result.enqueued).toBe(2 + 5 + 5);

    const selectedArtists = sender.sent
      .filter((call) => call.data.entityType === 'artist')
      .map((call) => call.data.entityId);
    expect(selectedArtists).toEqual(
      [freshNotFound.artistId, freshUnavailable.artistId, staleNotFound.artistId, staleUnavailable.artistId]
        .sort()
        .filter((id) => id !== freshNotFound.artistId && id !== freshUnavailable.artistId)
        .sort(),
    );
    expect(selectedArtists).not.toContain(cached.artistId);
    expect(selectedArtists).not.toContain(freshNotFound.artistId);
    expect(selectedArtists).not.toContain(freshUnavailable.artistId);
    expect(sender.sent.every((call) => call.options?.priority === -1)).toBe(true);
    expect(
      sender.sent.every(
        (call) =>
          call.options?.singletonKey === `${call.data.entityType}:${call.data.entityId}` &&
          call.options?.singletonSeconds === 3600,
      ),
    ).toBe(true);
  });

  it('returns zero and sends nothing when enrichment is disabled', async () => {
    await seedEntity();
    const sender = recordingSender();
    const disabledCtx = {
      ...ctx,
      config: { ...ctx.config, enableEnrichment: false },
    } as WorkerContext;
    expect(await enqueueMissingEnrichments(sender, disabledCtx)).toEqual({ enqueued: 0 });
    expect(sender.sent).toEqual([]);
  });

  it('bounds a sweep by maxEnqueued', async () => {
    await seedEntity();
    const sender = recordingSender();
    const result = await enqueueMissingEnrichments(sender, ctx, 1, 2);
    expect(result.enqueued).toBe(2);
    expect(sender.sent).toHaveLength(2);
  });

  it('pages deterministically artist → album → track in ascending id order', async () => {
    await seedEntity('First');
    await seedEntity('Second');
    await seedEntity('Third');
    const artistIds = (
      await sql<{ id: string }[]>`SELECT id FROM artists ORDER BY id`
    ).map((row) => row.id);
    const albumIds = (
      await sql<{ id: string }[]>`SELECT id FROM albums ORDER BY id`
    ).map((row) => row.id);
    const trackIds = (
      await sql<{ id: string }[]>`SELECT id FROM tracks ORDER BY id`
    ).map((row) => row.id);
    const sender = recordingSender();

    const result = await enqueueMissingEnrichments(sender, ctx, 2, 100);

    expect(result.enqueued).toBe(9);
    expect(sender.sent.map((call) => `${call.data.entityType}:${call.data.entityId}`)).toEqual([
      ...artistIds.map((id) => `artist:${id}`),
      ...albumIds.map((id) => `album:${id}`),
      ...trackIds.map((id) => `track:${id}`),
    ]);
  });
});

describe('automatic pipeline wiring (ADR-0027)', () => {
  it('sweeps new entities after an offline import.upload job without calling out', async () => {
    const { uploadId, importId } = await seedUpload();
    const { boss, sent } = capturingBoss();
    const queues = await registerQueues(boss, ctx, 1);

    const results = await queues.imports.handler([
      fakeJob({ importId, uploadId }),
    ]);

    expect(results.map((result) => result.status)).toEqual(['completed']);
    const jobs = sweepJobs(sent);
    expect(jobs).toHaveLength(3);
    expect(new Set(jobs.map((job) => job.entityType))).toEqual(
      new Set(['artist', 'album', 'track']),
    );
    expect(sent.filter((call) => call.name === QUEUES.enrichmentFetch).every((call) =>
      call.options?.priority === -1 &&
      call.options?.singletonSeconds === 3600 &&
      call.options?.singletonKey === `${call.data.entityType}:${call.data.entityId}`,
    )).toBe(true);
    expect(network.dnsLookup).not.toHaveBeenCalled();
    expect(network.request).not.toHaveBeenCalled();
  });

  it('sweeps new entities after import.scan without calling out', async () => {
    await copyFile(fixture('01-test-track.flac'), join(ctx.libraryRoot, 'scanned.flac'));
    const { boss, handlers, sent } = capturingBoss();
    await registerQueues(boss, ctx, 1);
    const scan = handlers.get(QUEUES.importScan);
    expect(scan).toBeDefined();

    await scan!([fakeJob({ scanRoot: ctx.libraryRoot })]);

    expect(sweepJobs(sent).map((job) => job.entityType).sort()).toEqual([
      'album',
      'artist',
      'track',
    ]);
    expect(network.dnsLookup).not.toHaveBeenCalled();
    expect(network.request).not.toHaveBeenCalled();
  });

  it('sweeps missing entities at boot and after library.gc, and never when disabled', async () => {
    await seedEntity('Boot Sweep');
    const bootBoss = capturingBoss();
    await sweepMissingEnrichments(bootBoss.boss, ctx);
    expect(sweepJobs(bootBoss.sent)).toHaveLength(3);

    const gcBoss = capturingBoss();
    await registerQueues(gcBoss.boss, ctx, 1);
    const gc = gcBoss.handlers.get(QUEUES.libraryGc);
    expect(gc).toBeDefined();
    await gc!([fakeJob({})]);
    expect(sweepJobs(gcBoss.sent)).toHaveLength(3);

    const disabledCtx = {
      ...ctx,
      config: { ...ctx.config, enableEnrichment: false },
    } as WorkerContext;
    const disabledBoss = capturingBoss();
    await sweepMissingEnrichments(disabledBoss.boss, disabledCtx);
    await registerQueues(disabledBoss.boss, disabledCtx, 1);
    expect(disabledBoss.handlers.has(QUEUES.enrichmentFetch)).toBe(false);
    const disabledGc = disabledBoss.handlers.get(QUEUES.libraryGc);
    await disabledGc!([fakeJob({})]);
    expect(sweepJobs(disabledBoss.sent)).toEqual([]);
    expect(network.dnsLookup).not.toHaveBeenCalled();
    expect(network.request).not.toHaveBeenCalled();
  });

  it('does not enqueue duplicate enrichment jobs across two real pg-boss sweeps', async () => {
    await seedEntity('Throttled');
    const boss = await startBoss(TEST_DATABASE_URL, silentLogger, {
      queues: enabledQueues(false, true),
    });
    try {
      await sql`DELETE FROM pgboss.job WHERE name = ${QUEUES.enrichmentFetch}`;
      await enqueueMissingEnrichments(boss, ctx);
      await enqueueMissingEnrichments(boss, ctx);
      const rows = await sql<{ data: EnrichmentJobData }[]>`
        SELECT data FROM pgboss.job WHERE name = ${QUEUES.enrichmentFetch}
      `;
      expect(rows).toHaveLength(3);
      expect(new Set(rows.map((row) => row.data.entityType))).toEqual(
        new Set(['artist', 'album', 'track']),
      );
    } finally {
      await boss.stop({ graceful: true, timeout: 1_000 });
      await sql`DELETE FROM pgboss.job WHERE name = ${QUEUES.enrichmentFetch}`.catch(
        () => undefined,
      );
    }
  });
});

describe('library.gc attempt cleanup', () => {
  it('deletes orphan metadata_enrichment_attempts rows and reports the count', async () => {
    const { artistId } = await seedEntity();
    const orphanId = uuidv7();
    await sql`
      INSERT INTO metadata_enrichment_attempts (entity_type, entity_id, outcome)
      VALUES ('artist', ${artistId}, 'not_found'), ('track', ${orphanId}, 'unavailable')
    `;
    const scoped = {
      ...ctx,
      derivedRoot: await mkdtemp(join(tmpdir(), 'berrydisco-gc-')),
    } as WorkerContext;
    try {
      const result = await runGc(scoped);
      expect(result.orphanEnrichmentAttempts).toBe(1);
      expect(await attempts()).toEqual([
        { entity_type: 'artist', entity_id: artistId, outcome: 'not_found' },
      ]);
    } finally {
      await rm(scoped.derivedRoot, { recursive: true, force: true });
    }
  });

  it('sweeps all orphan cache, attempt and artist image rows after an entity disappears', async () => {
    const { artistId, albumId, trackId } = await seedEntity('Vanished');
    const imageSha = 'c'.repeat(64);
    const enrichmentPayloads = [
      ['artist', artistId, { image: { contentType: 'image/png', sha256: imageSha } }],
      ['album', albumId, {}],
      ['track', trackId, {}],
    ] as const;
    for (const [entityType, entityId, payload] of enrichmentPayloads) {
      await sql`
        INSERT INTO metadata_enrichments
          (entity_type, entity_id, source, musicbrainz_id, payload)
        VALUES (
          ${entityType}, ${entityId}, 'musicbrainz', '11111111-1111-8111-8111-111111111111',
          ${sql.json(payload)}
        )
      `;
      await sql`
        INSERT INTO metadata_enrichment_attempts (entity_type, entity_id, outcome)
        VALUES (${entityType}, ${entityId}, 'unavailable')
      `;
    }
    const imagePath = join(ctx.derivedRoot, artistImageRelativePath(imageSha, 'image/png'));
    await mkdir(join(ctx.derivedRoot, 'enrichment', 'artist'), { recursive: true });
    await writeFile(imagePath, Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]));
    const old = new Date(Date.now() - 2 * 60 * 60 * 1000);
    await utimes(imagePath, old, old);

    await sql`DELETE FROM track_artists WHERE track_id = ${trackId}`;
    await sql`DELETE FROM tracks WHERE id = ${trackId}`;
    await sql`DELETE FROM albums WHERE id = ${albumId}`;
    await sql`DELETE FROM artists WHERE id = ${artistId}`;

    const result = await runGc(ctx);
    expect(result.orphanEnrichments).toBe(3);
    expect(result.orphanEnrichmentAttempts).toBe(3);
    expect(result.orphanEnrichmentImages).toBe(1);
    expect(await attempts()).toEqual([]);
    const cacheRows = await sql<{ count: number }[]>`
      SELECT count(*)::int AS count FROM metadata_enrichments
    `;
    expect(cacheRows[0]!.count).toBe(0);
    await expect(stat(imagePath)).rejects.toThrow();
  });
});


describe('artist enrichment photos and Wikipedia facts (ADR-0028)', () => {
  it('stores description, links and image bytes content-addressed, then GC prunes unreferenced files', async () => {
    const { artistId } = await seedEntity('Aphex Twin');
    const jpeg = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46, 0x49, 0x46]);
    const sha256 = sha256Hex(jpeg);
    const enrichment: ArtistEnrichment = {
      ...artistEnrichment,
      description: 'Richard David James is an English electronic musician.',
      wikipediaUrl: 'https://en.wikipedia.org/wiki/Aphex_Twin',
      aliases: ['AFX'],
      genres: ['ambient', 'idm'],
      members: [],
      links: [
        { type: 'wikipedia', url: 'https://en.wikipedia.org/wiki/Aphex_Twin' },
        { type: 'discogs', url: 'https://www.discogs.com/artist/1234' },
      ],
      image: { contentType: 'image/jpeg', sha256 },
    };
    const enricher = fakeEnricher({
      lookupArtistDetailed: async () => ({
        enrichment,
        image: { bytes: jpeg, contentType: 'image/jpeg', sha256 },
      }),
    });
    expect(
      await processEnrichmentJob(ctx, { entityType: 'artist', entityId: artistId }, { enricher }),
    ).toBe('stored');

    const row = await sql<{ payload: ArtistEnrichment }[]>`
      SELECT payload FROM metadata_enrichments
      WHERE entity_type = 'artist' AND entity_id = ${artistId}
    `;
    expect(row[0]?.payload.description).toBe(enrichment.description);
    expect(row[0]?.payload.links).toEqual(enrichment.links);
    expect(row[0]?.payload.image).toEqual({ contentType: 'image/jpeg', sha256 });

    const storedPath = join(ctx.derivedRoot, artistImageRelativePath(sha256, 'image/jpeg'));
    expect((await readFile(storedPath)).equals(jpeg)).toBe(true);

    const orphanSha = 'b'.repeat(64);
    const orphanPath = join(ctx.derivedRoot, artistImageRelativePath(orphanSha, 'image/jpeg'));
    const partialPath = `${storedPath}.part-interrupted`;
    await mkdir(join(ctx.derivedRoot, 'enrichment', 'artist'), { recursive: true });
    await writeFile(orphanPath, jpeg);
    await writeFile(partialPath, jpeg);
    const old = new Date(Date.now() - 2 * 60 * 60 * 1000);
    await utimes(orphanPath, old, old);
    await utimes(partialPath, old, old);

    const result = await runGc(ctx);
    expect(result.orphanEnrichmentImages).toBe(2);
    await expect(stat(orphanPath)).rejects.toThrow();
    await expect(stat(partialPath)).rejects.toThrow();
    await expect(stat(storedPath)).resolves.toBeTruthy();
  });
});

describe('album cover fallback storage (ADR-0029)', () => {
  it('stores a Deezer cover content-addressed and GC prunes unreferenced album covers', async () => {
    const { albumId } = await seedEntity('Cover Artist');
    const jpeg = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46, 0x49, 0x46]);
    const sha256 = sha256Hex(jpeg);
    const enrichment: AlbumEnrichment = {
      ...albumEnrichment,
      source: 'deezer',
      musicbrainzId: null,
      deezerId: 12977824,
      cover: { contentType: 'image/jpeg', sha256, source: 'deezer' },
    };
    const enricher = fakeEnricher({
      lookupAlbumDetailed: async () => ({
        enrichment,
        cover: { bytes: jpeg, contentType: 'image/jpeg', sha256 },
      }),
    });
    expect(
      await processEnrichmentJob(ctx, { entityType: 'album', entityId: albumId }, { enricher }),
    ).toBe('stored');

    const rows = await sql<{ source: string; musicbrainz_id: string | null; payload: AlbumEnrichment }[]>`
      SELECT source, musicbrainz_id, payload FROM metadata_enrichments
      WHERE entity_type = 'album' AND entity_id = ${albumId}
    `;
    expect(rows[0]?.source).toBe('deezer');
    expect(rows[0]?.musicbrainz_id).toBeNull();
    expect(rows[0]?.payload.cover).toEqual({
      contentType: 'image/jpeg',
      sha256,
      source: 'deezer',
    });
    const storedPath = join(ctx.derivedRoot, albumCoverRelativePath(sha256, 'image/jpeg'));
    expect((await readFile(storedPath)).equals(jpeg)).toBe(true);

    const orphanSha = 'd'.repeat(64);
    const orphanPath = join(ctx.derivedRoot, albumCoverRelativePath(orphanSha, 'image/jpeg'));
    await mkdir(join(ctx.derivedRoot, 'enrichment', 'album'), { recursive: true });
    await writeFile(orphanPath, jpeg);
    const old = new Date(Date.now() - 2 * 60 * 60 * 1000);
    await utimes(orphanPath, old, old);
    const result = await runGc(ctx);
    expect(result.orphanEnrichmentImages).toBe(1);
    await expect(stat(orphanPath)).rejects.toThrow();
    await expect(stat(storedPath)).resolves.toBeTruthy();
  });
});
