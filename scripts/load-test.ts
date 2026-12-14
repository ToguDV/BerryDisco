/**
 * Reference-host load test: three devices of one account against a capped stack.
 *
 *   --seed   imports real fixtures through the real upload pipeline, then inflates the
 *            catalogue to 2 000 tracks with SQL (the shape `bench-browse.ts` uses).
 *   --run    drives the three devices plus a browse burst, samples the containers and prints
 *            one JSON report on stdout (a copy goes to LOADTEST_OUT when it is set).
 *
 * Why it exists: `docs/product/ROADMAP.md` M1 exit criterion 8 (browse p95 < 150 ms at the 2k
 * reference library of PRODUCT_SPEC §10.1; `LOADTEST_INFLATE_TO=20000` raises it to the stress
 * case recorded in `docs/qa/LOAD_TEST.md`) and M2 criterion 3 were dev-host numbers. This script
 * measures them under
 * `deploy/loadtest/docker-compose.load.yml` (1 CPU / 1 GB per application container, 1 CPU /
 * 1 GB for Postgres). Method, numbers and the failure mode are in `docs/qa/LOAD_TEST.md`.
 *
 * Honesty rules the report keeps:
 *   - 20 real fixtures go through `POST /uploads` → chunk `PUT`s → `complete` → `import.upload`,
 *     so their `file_path`/`sha256` are genuine. Everything above that count is SQL inflation
 *     (paths that do not exist on disk), and the report says so in `seed.notes`.
 *   - Streaming only reads a file that was really imported. A 4-minute, 128 kbps CBR MP3 is
 *     generated with ffmpeg at seed time, because the committed fixtures are 2-second tones and
 *     bitrate pacing would be meaningless on them.
 *   - `PRODUCT_SPEC.md` §10.1 defines the browse target as 50 rps for 60 s. That rate cannot be
 *     issued through the HTTP surface: `docs/api/API.md` §11 budgets 600 authenticated JSON
 *     reads per minute per account, and one user's three devices share that window. The burst
 *     phase therefore runs at the documented ceiling and the report labels it as such.
 *
 * Phases are measured separately (`devices`, `burst`, `probe`) so a 429 from the probe cannot
 * leak into a browse p95.
 *
 * `--browse-under-import` (off by default, so existing runs do not change) adds the M3 exit
 * criterion 1 half that no earlier phase measured: `LOADTEST_BUI_FILES` (default 200) real files
 * are queued through `POST /uploads` -> chunk `PUT` -> `complete` at a paced enqueue rate while a
 * browse client keeps the 250 ms `LOADTEST_BROWSE_PACE_MS` cadence, and browse latency is recorded
 * over the import window (first enqueue to last terminal import). `--browse-under-import-only`
 * runs that phase alone against an already-seeded catalogue.
 */
import { createHash, randomUUID } from 'node:crypto';
import { spawn } from 'node:child_process';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createSql, type Sql } from '@berrydisco/db';

type Mode = 'seed' | 'run';

const REPO_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const FIXTURE_DIR = process.env.LOADTEST_FIXTURE_DIR ?? join(REPO_ROOT, 'test/fixtures');
const OUT_JSON = process.env.LOADTEST_OUT ?? '';
const SEED_JSON = process.env.LOADTEST_SEED_JSON ?? '/tmp/berrydisco-load/seed.json';
const WORK_DIR = process.env.LOADTEST_WORK_DIR ?? '/tmp/berrydisco-load';

const BASE = (process.env.LOADTEST_BASE_URL ?? 'http://127.0.0.1:18181/api/v1').replace(/\/$/, '');
const EMAIL = process.env.LOADTEST_EMAIL ?? process.env.ADMIN_EMAIL ?? '';
const PASSWORD = process.env.LOADTEST_PASSWORD ?? process.env.ADMIN_PASSWORD ?? '';
const DATABASE_URL = process.env.LOADTEST_DATABASE_URL ?? '';
const DOCKER_PROJECT = process.env.LOADTEST_DOCKER_PROJECT ?? 'berrydisco-load';

const DURATION_MS = numberEnv('LOADTEST_DURATION_MS', 600_000);
const BROWSE_PACE_MS = numberEnv('LOADTEST_BROWSE_PACE_MS', 250);
const BURST_RPS = numberEnv('LOADTEST_BURST_RPS', 8);
const BURST_SECONDS = numberEnv('LOADTEST_BURST_SECONDS', 60);
const BURST_WARMUP_SECONDS = numberEnv('LOADTEST_BURST_WARMUP_SECONDS', 10);
const PROBE_RPS = numberEnv('LOADTEST_PROBE_RPS', 15);
const PROBE_SECONDS = numberEnv('LOADTEST_PROBE_SECONDS', 75);
// `GET /search` has its own bucket in the contract (API.md §11: 120/min per account). The
// default paces just under 2 rps so the limiter's fixed 60 s window cannot overflow and a 429
// cannot contaminate the p95 the M3 exit criterion asks for.
const SEARCH_RPS = numberEnv('LOADTEST_SEARCH_RPS', 1.9);
const SEARCH_SECONDS = numberEnv('LOADTEST_SEARCH_SECONDS', 120);
const RADIO_REQUESTS = numberEnv('LOADTEST_RADIO_REQUESTS', 100);
const RADIO_RPS = numberEnv('LOADTEST_RADIO_RPS', 4);
const RADIO_LIMIT = 20;
const SEED_IMPORTS = numberEnv('LOADTEST_SEED_IMPORTS', 20);
const INFLATE_TO = numberEnv('LOADTEST_INFLATE_TO', 2_000);
// The target lines quote the size the run actually measured so the report cannot drift from
// PRODUCT_SPEC §10.1's reference library (2 000) or from a deliberate stress run (20 000).
const CATALOGUE_LABEL = INFLATE_TO >= 1_000 ? `${INFLATE_TO / 1_000}k` : `${INFLATE_TO}`;
const STREAM_SECONDS = numberEnv('LOADTEST_STREAM_SECONDS', 240);
const STREAM_BITRATE_KBPS = numberEnv('LOADTEST_STREAM_BITRATE_KBPS', 128);
const UPLOAD_EVERY_MS = numberEnv('LOADTEST_UPLOAD_EVERY_MS', 90_000);
const PLAYLIST_EVERY_MS = numberEnv('LOADTEST_PLAYLIST_EVERY_MS', 180_000);
const TELEMETRY_EVERY_MS = numberEnv('LOADTEST_TELEMETRY_EVERY_MS', 30_000);
const SEEK_EVERY_MS = numberEnv('LOADTEST_SEEK_EVERY_MS', 30_000);
const ALBUM_EVERY_MS = numberEnv('LOADTEST_ALBUM_EVERY_MS', 60_000);
const SAMPLE_EVERY_MS = numberEnv('LOADTEST_SAMPLE_EVERY_MS', 10_000);
const STREAM_CHUNK_MS = numberEnv('LOADTEST_STREAM_CHUNK_MS', 4_000);
const MEM_LIMIT_BYTES = numberEnv('LOADTEST_MEM_LIMIT_BYTES', 1024 * 1024 * 1024);
const TIMEOUT_MS = numberEnv('LOADTEST_REQUEST_TIMEOUT_MS', 30_000);
const FAIL_ON_MISS = process.env.LOADTEST_FAIL_ON_MISS === '1';
// Browse-while-importing (ROADMAP M3 exit criterion 1, second half). Enqueues are paced
// (`LOADTEST_BUI_ENQUEUE_PER_SECOND`) and the pending count is capped
// (`LOADTEST_BUI_QUEUE_TARGET`) so the shared 600/min `auth-read` window (API.md Section 11)
// cannot refuse browse reads and flatter or contaminate the p95: at the defaults the worst case
// is 4 browse reads/s (250 ms pace) + 2 files/s x 2 windowed calls (`POST /uploads`, `complete`)
// = 480/min, inside the window. Chunk `PUT`s and the batch import poll are scoped transfers and
// do not spend the window (apps/api/src/app.ts `isScopedTransfer`).
const BROWSE_UNDER_IMPORT =
  process.argv.includes('--browse-under-import') ||
  process.argv.includes('--browse-under-import-only') ||
  process.env.LOADTEST_BROWSE_UNDER_IMPORT === '1';
const BROWSE_UNDER_IMPORT_ONLY = process.argv.includes('--browse-under-import-only');
const BUI_FILES = Math.round(numberEnv('LOADTEST_BUI_FILES', 200));
const BUI_QUEUE_TARGET = Math.max(1, Math.round(numberEnv('LOADTEST_BUI_QUEUE_TARGET', 8)));
const BUI_ENQUEUE_PER_SECOND = numberEnv('LOADTEST_BUI_ENQUEUE_PER_SECOND', 2);
const BUI_POLL_INTERVAL_MS = Math.round(numberEnv('LOADTEST_BUI_POLL_INTERVAL_MS', 500));
const BUI_TIMEOUT_MS = Math.round(numberEnv('LOADTEST_BUI_TIMEOUT_MS', 900_000));

function numberEnv(name: string, fallback: number): number {
  const raw = process.env[name];
  if (!raw) return fallback;
  const value = Number(raw);
  if (!Number.isFinite(value) || value < 0) throw new Error(`${name} must be a positive number`);
  return value;
}

function log(message: string): void {
  process.stderr.write(`${message}\n`);
}

/** Deterministic PRNG: the same `LOADTEST_SEED` produces the same seeks, permutations, jitter. */
function mulberry32(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4_294_967_296;
  };
}

const random = mulberry32(Number(process.env.LOADTEST_SEED ?? 20261207));

/**
 * Per-process marker inside the upload trailers. Without it a second run on the same database
 * re-uploads byte-identical copies and the pipeline correctly answers 409 `already_exists`
 * (observed in run 2 on 2026-12-07, which is why device C now tags its trailers with it).
 */
const RUN_NONCE = randomUUID().slice(0, 8);

function randInt(min: number, max: number): number {
  return min + Math.floor(random() * (max - min + 1));
}

function sleep(ms: number): Promise<void> {
  return new Promise((done) => setTimeout(done, Math.max(0, ms)));
}

function percentile(values: number[], p: number): number {
  if (values.length === 0) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  const index = Math.min(sorted.length - 1, Math.floor((p / 100) * sorted.length));
  return sorted[index]!;
}

function round1(value: number): number {
  return Math.round(value * 10) / 10;
}

// ---------------------------------------------------------------------------------------------
// Metrics, per phase
// ---------------------------------------------------------------------------------------------

type Phase = 'devices' | 'burst' | 'search' | 'recommend' | 'probe' | 'browse-under-import';

interface EndpointStats {
  requests: number;
  ok: number;
  clientErrors: number;
  serverErrors: number;
  networkErrors: number;
  rateLimited: number;
  retryAfter: string[];
  bytes: number;
  durationsMs: number[];
}

function newStats(): EndpointStats {
  return {
    requests: 0,
    ok: 0,
    clientErrors: 0,
    serverErrors: 0,
    networkErrors: 0,
    rateLimited: 0,
    retryAfter: [],
    bytes: 0,
    durationsMs: [],
  };
}

class Metrics {
  phase: Phase = 'devices';
  private readonly byPhase = new Map<Phase, Map<string, EndpointStats>>();
  readonly events: { kind: string; phase: Phase; at: string; detail: string }[] = [];

  private statsFor(key: string): EndpointStats {
    let table = this.byPhase.get(this.phase);
    if (!table) {
      table = new Map();
      this.byPhase.set(this.phase, table);
    }
    let stats = table.get(key);
    if (!stats) {
      stats = newStats();
      table.set(key, stats);
    }
    return stats;
  }

  record(
    key: string,
    durationMs: number,
    status: number,
    bytes: number,
    retryAfter: string | null,
  ): void {
    const stats = this.statsFor(key);
    stats.requests += 1;
    stats.durationsMs.push(durationMs);
    stats.bytes += bytes;
    if (status === 0) stats.networkErrors += 1;
    else if (status === 429) {
      stats.rateLimited += 1;
      if (retryAfter) stats.retryAfter.push(retryAfter);
    } else if (status >= 500) stats.serverErrors += 1;
    else if (status >= 400) stats.clientErrors += 1;
    else stats.ok += 1;
  }

  note(kind: string, detail: string): void {
    this.events.push({ kind, phase: this.phase, at: new Date().toISOString(), detail });
  }

  endpoint(phase: Phase, key: string): EndpointStats | undefined {
    return this.byPhase.get(phase)?.get(key);
  }

  summary(): Record<Phase, Record<string, unknown>> {
    const out = {
      devices: {},
      burst: {},
      search: {},
      recommend: {},
      probe: {},
      'browse-under-import': {},
    } as Record<Phase, Record<string, unknown>>;
    for (const [phase, table] of this.byPhase.entries()) {
      for (const [key, stats] of [...table.entries()].sort(([a], [b]) => a.localeCompare(b))) {
        const errors = stats.clientErrors + stats.serverErrors + stats.networkErrors;
        out[phase][key] = {
          requests: stats.requests,
          ok: stats.ok,
          errors,
          clientErrors: stats.clientErrors,
          serverErrors: stats.serverErrors,
          networkErrors: stats.networkErrors,
          rateLimited: stats.rateLimited,
          retryAfter: [...new Set(stats.retryAfter)],
          errorRatePct: stats.requests === 0 ? 0 : round1((errors / stats.requests) * 100),
          p50Ms: round1(percentile(stats.durationsMs, 50)),
          p95Ms: round1(percentile(stats.durationsMs, 95)),
          p99Ms: round1(percentile(stats.durationsMs, 99)),
          maxMs: round1(percentile(stats.durationsMs, 100)),
          bytes: stats.bytes,
        };
      }
    }
    return out;
  }
}

// ---------------------------------------------------------------------------------------------
// API client
// ---------------------------------------------------------------------------------------------

interface ApiResponse {
  status: number;
  headers: Headers;
  body: Buffer;
  text: string;
  json: unknown;
  ttfbMs: number;
  totalMs: number;
  networkError: string | null;
}

interface Session {
  accessToken: string;
  refreshToken: string;
  deviceId: string;
  accessExpiresAtMs: number;
}

function tokenExpiryMs(token: string): number {
  const payload = token.split('.')[1];
  if (!payload) return Date.now();
  const decoded = JSON.parse(Buffer.from(payload, 'base64url').toString('utf8')) as { exp?: number };
  return typeof decoded.exp === 'number' ? decoded.exp * 1000 : Date.now();
}

interface RequestInit {
  method?: string;
  headers?: Record<string, string>;
  body?: Buffer | string;
}

class Client {
  session: Session | null = null;
  private refreshing: Promise<void> | null = null;

  constructor(
    readonly label: string,
    readonly metrics: Metrics,
  ) {}

  /** Unrecorded request: used for setup, warmup and the refresh inside `call`. */
  async raw(_key: string, path: string, init: RequestInit = {}): Promise<ApiResponse> {
    const headers: Record<string, string> = { ...init.headers };
    if (this.session) headers.authorization = `Bearer ${this.session.accessToken}`;
    const started = performance.now();
    let response: Response;
    try {
      response = await fetch(`${BASE}${path}`, {
        method: init.method ?? 'GET',
        headers,
        body: init.body as BodyInit | undefined,
        signal: AbortSignal.timeout(TIMEOUT_MS),
      });
    } catch (error) {
      const duration = performance.now() - started;
      return {
        status: 0,
        headers: new Headers(),
        body: Buffer.alloc(0),
        text: '',
        json: null,
        ttfbMs: duration,
        totalMs: duration,
        networkError: error instanceof Error ? error.message : String(error),
      };
    }
    const ttfb = performance.now() - started;
    const body = Buffer.from(await response.arrayBuffer());
    const duration = performance.now() - started;
    const contentType = response.headers.get('content-type') ?? '';
    const text = body.length > 0 && body.length < 8_000_000 ? body.toString('utf8') : '';
    let json: unknown = null;
    if (contentType.includes('json') && text) {
      try {
        json = JSON.parse(text);
      } catch {
        json = null;
      }
    }
    return {
      status: response.status,
      headers: response.headers,
      body,
      text,
      json,
      ttfbMs: ttfb,
      totalMs: duration,
      networkError: null,
    };
  }

  /** Records the request under `key`; retries once after a real refresh on an expired token. */
  async call(key: string, path: string, init: RequestInit = {}): Promise<ApiResponse> {
    let result = await this.raw(key, path, init);
    if (result.status === 401 && this.session) {
      await this.refresh('401-retry');
      result = await this.raw(key, path, init);
    }
    this.metrics.record(
      key,
      result.totalMs,
      result.status,
      result.body.length,
      result.headers.get('retry-after'),
    );
    return result;
  }

  async refresh(reason: string): Promise<void> {
    if (this.refreshing) {
      await this.refreshing;
      return;
    }
    this.refreshing = (async () => {
      if (!this.session) throw new Error(`${this.label}: no session to refresh`);
      const response = await this.raw('POST /auth/refresh', '/auth/refresh', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ refreshToken: this.session.refreshToken }),
      });
      this.metrics.record(
        'POST /auth/refresh',
        response.totalMs,
        response.status,
        response.body.length,
        response.headers.get('retry-after'),
      );
      if (response.status !== 200) {
        throw new Error(
          `${this.label}: refresh failed with ${response.status}: ${response.text.slice(0, 200)}`,
        );
      }
      const tokens = response.json as { accessToken: string; refreshToken: string };
      this.session = {
        ...this.session,
        accessToken: tokens.accessToken,
        refreshToken: tokens.refreshToken,
        accessExpiresAtMs: tokenExpiryMs(tokens.accessToken),
      };
      this.metrics.note('auth-refresh', `${this.label}: ${reason}`);
    })();
    try {
      await this.refreshing;
    } finally {
      this.refreshing = null;
    }
  }
}

async function login(
  metrics: Metrics,
  label: string,
  deviceName: string,
  platform: 'desktop' | 'cli',
): Promise<Client> {
  const client = new Client(label, metrics);
  const deviceId = randomUUID();
  const response = await client.raw('POST /auth/login', '/auth/login', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({
      email: EMAIL,
      password: PASSWORD,
      deviceId,
      deviceName,
      platform,
    }),
  });
  if (response.status !== 200) {
    throw new Error(`login failed (${response.status}): ${response.text.slice(0, 300)}`);
  }
  const tokens = response.json as { accessToken: string; refreshToken: string };
  client.session = {
    accessToken: tokens.accessToken,
    refreshToken: tokens.refreshToken,
    deviceId,
    accessExpiresAtMs: tokenExpiryMs(tokens.accessToken),
  };
  return client;
}

// ---------------------------------------------------------------------------------------------
// Upload through the real pipeline
// ---------------------------------------------------------------------------------------------

interface UploadOutcome {
  status: string;
  trackId: string | null;
  importId: string | null;
  bytes: number;
  wallMs: number;
  warnings: number;
  error: string | null;
}

const CHUNK_SIZE_BYTES = 8_388_608;

/** `POST /uploads` → chunk `PUT`s → `complete` → poll `GET /imports/{id}` until terminal. */
async function uploadFile(
  client: Client,
  filename: string,
  bytes: Buffer,
  options: { poll: boolean } = { poll: true },
): Promise<UploadOutcome> {
  const started = performance.now();
  const digest = createHash('sha256').update(bytes).digest('hex');
  const init = await client.call('POST /uploads', '/uploads', {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'idempotency-key': randomUUID() },
    body: JSON.stringify({ filename, sizeBytes: bytes.length, sha256: digest, contentType: 'audio/mpeg' }),
  });
  if (init.status !== 201) {
    return {
      status: `init-${init.status}`,
      trackId: null,
      importId: null,
      bytes: 0,
      wallMs: performance.now() - started,
      warnings: 0,
      error: init.text.slice(0, 300),
    };
  }
  const uploadId = (init.json as { uploadId: string }).uploadId;
  const chunkCount = Math.ceil(bytes.length / CHUNK_SIZE_BYTES);
  for (let index = 0; index < chunkCount; index += 1) {
    const start = index * CHUNK_SIZE_BYTES;
    const slice = bytes.subarray(start, Math.min(bytes.length, start + CHUNK_SIZE_BYTES));
    const put = await client.call(
      'PUT /uploads/{id}/chunks/{index}',
      `/uploads/${uploadId}/chunks/${index}`,
      {
        method: 'PUT',
        headers: {
          'content-type': 'application/octet-stream',
          'content-range': `bytes ${start}-${start + slice.length - 1}/${bytes.length}`,
        },
        body: slice,
      },
    );
    if (put.status !== 204) {
      return {
        status: `chunk-${put.status}`,
        trackId: null,
        importId: null,
        bytes: bytes.length,
        wallMs: performance.now() - started,
        warnings: 0,
        error: put.text.slice(0, 300),
      };
    }
  }
  const complete = await client.call('POST /uploads/{id}/complete', `/uploads/${uploadId}/complete`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'idempotency-key': randomUUID() },
    body: JSON.stringify({}),
  });
  if (complete.status !== 202) {
    return {
      status: complete.status === 409 ? 'duplicate' : `complete-${complete.status}`,
      trackId: null,
      importId: null,
      bytes: bytes.length,
      wallMs: performance.now() - started,
      warnings: 0,
      error: complete.status === 409 ? null : complete.text.slice(0, 300),
    };
  }
  const job = complete.json as { importId: string; status: string };
  if (!options.poll) {
    return {
      status: job.status,
      trackId: null,
      importId: job.importId,
      bytes: bytes.length,
      wallMs: performance.now() - started,
      warnings: 0,
      error: null,
    };
  }
  for (let attempt = 0; attempt < 300; attempt += 1) {
    await sleep(500);
    const poll = await client.call('GET /imports/{id}', `/imports/${job.importId}`);
    if (poll.status !== 200) continue;
    const row = poll.json as {
      status: string;
      trackId: string | null;
      warnings: unknown[];
      error: { message?: string } | null;
    };
    if (row.status === 'succeeded' || row.status === 'partial' || row.status === 'failed') {
      return {
        status: row.status,
        trackId: row.trackId,
        importId: job.importId,
        bytes: bytes.length,
        wallMs: performance.now() - started,
        warnings: Array.isArray(row.warnings) ? row.warnings.length : 0,
        error: row.error?.message ?? null,
      };
    }
  }
  return {
    status: 'timeout',
    trackId: null,
    importId: job.importId,
    bytes: bytes.length,
    wallMs: performance.now() - started,
    warnings: 0,
    error: 'import did not settle within 150 s',
  };
}

/**
 * A copy of a fixture with a short trailer, so `sha256` is unique while the audio and tags stay
 * exactly those of the committed fixture. Same trick as `bench-import.ts`.
 */
function withTrailer(bytes: Buffer, marker: string): Buffer {
  return Buffer.concat([bytes, Buffer.from(marker, 'latin1')]);
}

// ---------------------------------------------------------------------------------------------
// Seed
// ---------------------------------------------------------------------------------------------

interface StreamTrack {
  id: string;
  fileSize: number;
  bitrateKbps: number;
  durationMs: number;
  title: string;
}

interface SeedFile {
  seededAt: string;
  baseUrl: string;
  database: string;
  realImports: number;
  inflatedRows: number;
  totalTracks: number;
  streamTrack: StreamTrack;
  albumIds: string[];
  artistIds: string[];
  trackIds: string[];
  playlist: { id: string; itemIds: string[] };
  notes: string[];
}

async function runFfmpeg(args: string[]): Promise<void> {
  await new Promise<void>((done, fail) => {
    const child = spawn('ffmpeg', args, { stdio: ['ignore', 'ignore', 'pipe'] });
    let stderr = '';
    child.stderr?.on('data', (chunk: Buffer) => {
      stderr += chunk.toString('utf8');
    });
    child.once('error', fail);
    child.once('exit', (code) => {
      if (code === 0) done();
      else fail(new Error(`ffmpeg exited ${code}: ${stderr.slice(-500)}`));
    });
  });
}

/**
 * Fixtures the seed re-uploads with a trailer to make `sha256` unique.
 *
 * `repeatable` is false for MP4: appending bytes after the last atom makes `music-metadata`'s MP4
 * parser read a bogus atom size (`Atom size exceeds remaining bytes`), so the worker retries it
 * three times and marks it failed. That is correct behaviour on a corrupt file, but it is not an
 * import, so the seed uploads the m4a byte-identical exactly once instead. MP3 frame streams and
 * FLAC ignore trailing bytes.
 */
const SEED_FIXTURES: { name: string; repeatable: boolean }[] = [
  { name: '02-mp3-track.mp3', repeatable: true },
  { name: '01-test-track.flac', repeatable: true },
  { name: '04-untagged.mp3', repeatable: true },
  { name: '05-second-track.flac', repeatable: true },
  { name: '06-aac-faststart.m4a', repeatable: false },
];

async function seed(): Promise<SeedFile> {
  if (!DATABASE_URL) throw new Error('LOADTEST_DATABASE_URL is required for --seed');
  const notes: string[] = [];
  const metrics = new Metrics();
  const client = await login(metrics, 'seed', 'load-test-seeder', 'cli');

  await mkdir(WORK_DIR, { recursive: true });
  const longFixture = join(WORK_DIR, `long-${STREAM_BITRATE_KBPS}kbps-${STREAM_SECONDS}s.mp3`);
  log(`generating the stream fixture: ffmpeg sine ${STREAM_SECONDS}s @ ${STREAM_BITRATE_KBPS} kbps CBR MP3`);
  await runFfmpeg([
    '-hide_banner',
    '-loglevel',
    'error',
    '-y',
    '-f',
    'lavfi',
    '-i',
    `sine=frequency=220:duration=${STREAM_SECONDS}`,
    '-c:a',
    'libmp3lame',
    '-b:a',
    `${STREAM_BITRATE_KBPS}k`,
    '-write_xing',
    '0',
    '-metadata',
    'title=Load Test Long Track',
    '-metadata',
    'artist=Load Test Artist',
    '-metadata',
    'album=Load Test Album',
    '-metadata',
    'date=2024',
    '-metadata',
    'track=1',
    longFixture,
  ]);
  const longBytes = await readFile(longFixture);

  const uploads: { name: string; bytes: Buffer }[] = [
    { name: 'load-test-long-track.mp3', bytes: longBytes },
  ];
  const committed = new Map<string, Buffer>();
  for (const fixture of SEED_FIXTURES) {
    committed.set(fixture.name, await readFile(join(FIXTURE_DIR, fixture.name)));
  }
  // The m4a goes in byte-identical, once, because a trailer would corrupt it (see SEED_FIXTURES).
  const onceOnly = SEED_FIXTURES.filter((fixture) => !fixture.repeatable && fixture.name.endsWith('.m4a'));
  uploads.push({ name: onceOnly[0]!.name, bytes: committed.get(onceOnly[0]!.name)! });
  const repeatable = SEED_FIXTURES.filter((fixture) => fixture.repeatable);
  let index = 0;
  while (uploads.length < SEED_IMPORTS) {
    const fixture = repeatable[index % repeatable.length]!;
    const base = committed.get(fixture.name)!;
    index += 1;
    const extension = fixture.name.slice(fixture.name.lastIndexOf('.'));
    uploads.push({
      name: `${fixture.name.replace(/\.[^.]+$/, '')}-lt${String(index).padStart(3, '0')}${extension}`,
      bytes: withTrailer(base, `LT${String(index).padStart(6, '0')}`),
    });
  }

  log(`importing ${uploads.length} real files through POST /uploads -> import.upload`);
  const outcomes: UploadOutcome[] = [];
  for (const file of uploads) {
    const outcome = await uploadFile(client, file.name, file.bytes);
    outcomes.push(outcome);
    log(`  ${file.name}: ${outcome.status} in ${outcome.wallMs.toFixed(0)} ms`);
  }
  const imported = outcomes.filter((row) => row.trackId !== null);
  const failed = outcomes.filter((row) => row.status !== 'succeeded' && row.status !== 'partial');
  if (failed.length > 0) {
    throw new Error(
      `seeding refuses to inflate over failed imports: ` +
        failed.map((row) => `${row.status}: ${row.error ?? ''}`).join('; '),
    );
  }
  notes.push(
    `real imports: ${imported.length} files reached succeeded/partial through the real pipeline ` +
      `(POST /uploads, chunk PUT, complete, import.upload, worker). Their file_path and sha256 are genuine.`,
  );
  notes.push(
    `the AAC/MP4 fixture (06-aac-faststart.m4a) was imported byte-identical exactly once: appending a ` +
      `trailer to an MP4 makes the atom walk fail, and the worker then retries three times before ` +
      `marking the job failed (observed during the first seed attempt on 2026-12-07)`,
  );
  notes.push(
    `stream fixture: ${longFixture}, ${longBytes.length} bytes, ${STREAM_BITRATE_KBPS} kbps CBR, ` +
      `${STREAM_SECONDS} s, generated by ffmpeg at seed time and imported like any other file.`,
  );

  const streamTrackId = outcomes[0]!.trackId;
  if (!streamTrackId) throw new Error('the long stream fixture did not import');

  const sql = createSql(DATABASE_URL, { max: 4, applicationName: 'berrydisco-loadtest-seed' });
  try {
    const streamRows = await sql<
      { id: string; title: string; file_size: number; duration_ms: number; bitrate_kbps: number }[]
    >`
      SELECT id, title, file_size::int AS file_size, duration_ms::int AS duration_ms,
             COALESCE(bitrate_kbps, 0)::int AS bitrate_kbps
      FROM tracks WHERE id = ${streamTrackId}
    `;
    const streamRow = streamRows[0];
    if (!streamRow) throw new Error('the stream track is not in the index');

    const existing = await sql<{ count: number }[]>`SELECT count(*)::int AS count FROM tracks`;
    const already = Number(existing[0]?.count ?? 0);
    const toInflate = Math.max(0, INFLATE_TO - already);

    if (toInflate > 0) {
      log(`SQL-inflating the catalogue by ${toInflate} rows (their paths stay off disk)`);
      const started = Date.now();
      const albumCount = 400;
      await sql`
        INSERT INTO artists (id, name, name_key, sort_name)
        VALUES ('0194d3f2-2000-7000-8000-000000000001', 'Bench Artist', 'bench artist', 'Bench Artist')
        ON CONFLICT DO NOTHING
      `;
      await sql`
        INSERT INTO albums (id, album_artist_id, title, title_key, year)
        SELECT
          ('0194d3f2-3000-7000-8000-' || lpad(i::text, 12, '0'))::uuid,
          '0194d3f2-2000-7000-8000-000000000001'::uuid,
          'Bench Album ' || i,
          'bench album ' || i,
          1990 + (i % 30)
        FROM generate_series(1, ${albumCount}) AS i
        ON CONFLICT DO NOTHING
      `;
      await sql`
        INSERT INTO tracks (
          id, album_id, title, title_key, track_no, disc_no, duration_ms, year,
          codec, container, bitrate_kbps, bitrate_mode, sample_rate_hz, channels,
          metadata_confidence, file_path, sha256, file_size, added_at, search_doc
        )
        SELECT
          ('0194d3f2-4000-7000-8000-' || lpad(i::text, 12, '0'))::uuid,
          ('0194d3f2-3000-7000-8000-' || lpad(((i % ${albumCount}) + 1)::text, 12, '0'))::uuid,
          'Bench Track ' || i,
          'bench track ' || i,
          (i % 20) + 1,
          1,
          180000 + (i % 120) * 1000,
          1990 + (i % 30),
          CASE WHEN i % 3 = 0 THEN 'flac' ELSE 'mp3' END,
          CASE WHEN i % 3 = 0 THEN 'flac' ELSE 'mp3' END,
          256,
          CASE WHEN i % 3 = 0 THEN 'lossless' ELSE 'lossy' END,
          44100,
          2,
          CASE WHEN i % 10 = 0 THEN 'low' ELSE 'high' END,
          'Bench Artist/Bench Album ' || ((i % ${albumCount}) + 1) || '/' ||
            lpad(((i % 20) + 1)::text, 2, '0') || ' Bench Track ' || i ||
            CASE WHEN i % 3 = 0 THEN '.flac' ELSE '.mp3' END,
          md5('load-' || i) || md5('load-salt-' || i),
          4096,
          now() - (i || ' minutes')::interval,
          to_tsvector('simple', 'Bench Track ' || i || ' Bench Artist Bench Album ' || ((i % ${albumCount}) + 1))
        FROM generate_series(1, ${toInflate}) AS i
        ON CONFLICT DO NOTHING
      `;
      await sql`
        INSERT INTO track_artists (track_id, artist_id, position)
        SELECT t.id, '0194d3f2-2000-7000-8000-000000000001'::uuid, 0
        FROM tracks t
        WHERE t.file_path LIKE 'Bench Artist/%'
        ON CONFLICT DO NOTHING
      `;
      // Without this the plan for the first ~30 s of the run is built from pre-inflation
      // statistics (autoanalyze fires on its own schedule); an explicit ANALYZE makes the
      // measurement independent of that timing. Observed in run 3: autoanalyze at 22:45:22,
      // i.e. 30 s after the load started.
      await sql`ANALYZE tracks, albums, artists, track_artists`;
      notes.push('ANALYZE tracks, albums, artists, track_artists run once after inflation');
      notes.push(
        `catalogue inflated in ${Date.now() - started} ms: ${toInflate} rows inserted with ` +
          `INSERT ... generate_series, ${already} real rows kept. Their file_path starts with ` +
          `"Bench Artist/" and does not exist on disk: they are browse-only, and streaming one ` +
          `would answer 404 file_missing. Every browse number in the report is measured against ` +
          `this mix, not against ${INFLATE_TO} real files.`,
      );
    }

    const albumRows = await sql<{ id: string }[]>`
      SELECT id FROM albums ORDER BY title_key, id LIMIT 200
    `;
    // Ordered by track count: the worst browse path is a track list filtered by the artist that
    // holds the most tracks (the SQL-inflated "Bench Artist" holds every inflated row in this
    // fixture, so its share grows with `LOADTEST_INFLATE_TO`), and the
    // burst has to include that path or its p95 is a best case.
    const artistRows = await sql<{ id: string }[]>`
      SELECT a.id, count(ta.track_id)::int AS tracks
      FROM artists a
      LEFT JOIN track_artists ta ON ta.artist_id = a.id
      GROUP BY a.id
      ORDER BY tracks DESC, a.name_key, a.id
      LIMIT 50
    `;
    const realTracks = await sql<{ id: string }[]>`
      SELECT id FROM tracks WHERE file_path NOT LIKE 'Bench Artist/%' ORDER BY added_at DESC
    `;
    const total = await sql<{ count: number }[]>`SELECT COUNT(*)::int AS count FROM tracks`;
    if (Number(total[0]?.count ?? 0) < INFLATE_TO) {
      throw new Error(`catalogue holds ${total[0]?.count} tracks, expected at least ${INFLATE_TO}`);
    }

    const trackIds = realTracks.map((row) => row.id);
    const playlistName = `Load Test Mix ${new Date().toISOString().slice(0, 19)}`;
    const created = await client.call('POST /playlists', '/playlists', {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'idempotency-key': randomUUID() },
      body: JSON.stringify({ name: playlistName }),
    });
    if (created.status !== 201) throw new Error(`playlist create failed: ${created.status} ${created.text}`);
    const playlistId = (created.json as { id: string }).id;
    const added = await client.call('POST /playlists/{id}/items', `/playlists/${playlistId}/items`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'idempotency-key': randomUUID() },
      body: JSON.stringify({ trackIds: trackIds.slice(0, 20) }),
    });
    if (added.status !== 201) {
      throw new Error(`playlist items failed: ${added.status} ${added.text}`);
    }
    const items = (added.json as { items: { id: string }[] }).items;
    notes.push(
      `playlist ${playlistId} created through POST /playlists with ${items.length} real tracks; ` +
        `device B reorders it with PATCH /playlists/{id}/items`,
    );

    const report: SeedFile = {
      seededAt: new Date().toISOString(),
      baseUrl: BASE,
      database: DATABASE_URL.replace(/:[^:@/]*@/, ':***@'),
      realImports: imported.length,
      inflatedRows: toInflate,
      totalTracks: Number(total[0]?.count ?? 0),
      streamTrack: {
        id: streamRow.id,
        title: streamRow.title,
        fileSize: streamRow.file_size,
        bitrateKbps: streamRow.bitrate_kbps || STREAM_BITRATE_KBPS,
        durationMs: streamRow.duration_ms,
      },
      albumIds: albumRows.map((row) => row.id),
      artistIds: artistRows.map((row) => row.id),
      trackIds,
      playlist: { id: playlistId, itemIds: items.map((item) => item.id) },
      notes,
    };
    await mkdir(dirname(SEED_JSON), { recursive: true });
    await writeFile(SEED_JSON, `${JSON.stringify(report, null, 2)}\n`);
    log(`seed written to ${SEED_JSON}`);
    return report;
  } finally {
    await sql.end({ timeout: 5 });
  }
}

// ---------------------------------------------------------------------------------------------
// Load: three devices
// ---------------------------------------------------------------------------------------------

interface DeviceCounters {
  requests: number;
  streamBytes: number;
  underruns: number;
  seeks: number;
  uploads: number;
  importsDone: number;
  playEvents: number;
  reorders: number;
}

function newCounters(): DeviceCounters {
  return {
    requests: 0,
    streamBytes: 0,
    underruns: 0,
    seeks: 0,
    uploads: 0,
    importsDone: 0,
    playEvents: 0,
    reorders: 0,
  };
}

interface StreamStats {
  bytesReceived: number;
  underruns: number;
  stallMs: number;
  seeks: number;
  requests: number;
  ttfbMs: number[];
  /** Time to receive each Range, compared against the pacing budget (`STREAM_CHUNK_MS`). */
  deliveryMs: number[];
  deliveryBytes: number;
  pacingBudgetMs: number;
  /** Offset from run start to the first successful stream response, in ms. */
  firstResponseAt: number | null;
}

/** Device A: one track, continuous playback, Range requests paced at the file's bitrate. */
async function deviceDesktop(
  client: Client,
  seedFile: SeedFile,
  until: number,
  stream: StreamStats,
  counters: DeviceCounters,
): Promise<void> {
  const track = seedFile.streamTrack;
  const bytesPerSec = (track.bitrateKbps * 1000) / 8;
  const chunkBytes = Math.max(1024, Math.round((bytesPerSec * STREAM_CHUNK_MS) / 1000));
  let position = 0;
  let nextSeekAt = Date.now() + SEEK_EVERY_MS;
  let nextAlbumAt = Date.now() + ALBUM_EVERY_MS;
  const albumId = seedFile.albumIds[0] ?? '';

  while (Date.now() < until) {
    if (Date.now() >= nextSeekAt) {
      position = randInt(0, Math.max(0, track.fileSize - chunkBytes - 1));
      nextSeekAt = Date.now() + SEEK_EVERY_MS;
      stream.seeks += 1;
      counters.seeks += 1;
    }
    const start = Math.min(position, Math.max(0, track.fileSize - chunkBytes));
    const end = Math.min(track.fileSize - 1, start + chunkBytes - 1);
    const issuedAt = Date.now();
    const response = await client.call('GET /tracks/{id}/stream', `/tracks/${track.id}/stream`, {
      headers: { range: `bytes=${start}-${end}`, 'accept-encoding': 'identity' },
    });
    const finishedAt = Date.now();
    stream.requests += 1;
    counters.requests += 1;
    if (response.status === 206 || response.status === 200) {
      stream.ttfbMs.push(response.ttfbMs);
      stream.bytesReceived += response.body.length;
      counters.streamBytes += response.body.length;
    }
    // Playback consumes `chunkBytes` over `STREAM_CHUNK_MS`; bytes that arrive later than that
    // would have drained the buffer, which is what a client shows as a stall.
    const expectedDoneAt = issuedAt + STREAM_CHUNK_MS;
    if (finishedAt > expectedDoneAt) {
      stream.underruns += 1;
      counters.underruns += 1;
      stream.stallMs += finishedAt - expectedDoneAt;
    }
    stream.deliveryMs.push(finishedAt - issuedAt);
    stream.deliveryBytes += response.body.length;
    if (stream.firstResponseAt === null && (response.status === 206 || response.status === 200)) {
      stream.firstResponseAt = Date.now();
    }
    position = end + 1;
    if (position >= track.fileSize) position = 0; // the track ends and playback restarts

    await sleep(expectedDoneAt - Date.now());

    if (Date.now() >= nextAlbumAt && albumId) {
      nextAlbumAt = Date.now() + ALBUM_EVERY_MS;
      await client.call('GET /albums/{id}', `/albums/${albumId}`);
      counters.requests += 1;
      await client.call('GET /tracks?albumId=', `/tracks?limit=50&albumId=${albumId}`);
      counters.requests += 1;
    }
  }
}

/** Device B: browse loops, playlist pull + reorder, one real auth refresh at the midpoint. */
async function deviceLaptop(
  client: Client,
  seedFile: SeedFile,
  until: number,
  counters: DeviceCounters,
): Promise<void> {
  // A cursor is only valid for the query fingerprint that produced it (API.md §6), so each
  // distinct sort keeps its own; sharing one made every `sort=-addedAt` page a 400.
  const cursors: Record<string, string | null> = { title: null, addedAt: null, albums: null, artists: null };
  const albumIds = [...seedFile.albumIds];
  const artistIds = [...seedFile.artistIds];
  let step = 0;
  let nextPlaylistAt = Date.now() + 3_000;
  let nextReorderAt = Date.now() + PLAYLIST_EVERY_MS;
  let itemIds = [...seedFile.playlist.itemIds];
  const refreshedAt = Date.now() + Math.round((until - Date.now()) / 2);
  let didRefresh = false;

  const fetchPage = async (
    key: string,
    path: string,
    cursorKey: 'title' | 'addedAt' | 'albums' | 'artists',
  ): Promise<void> => {
    const cursor = cursors[cursorKey] ?? null;
    const response = await client.call(key, path);
    counters.requests += 1;
    if (response.status !== 200) return;
    const page = response.json as {
      items?: { id?: string; albumId?: string }[];
      nextCursor?: string | null;
    };
    const items = Array.isArray(page.items) ? page.items : [];
    for (const item of items) {
      if (typeof item.albumId === 'string' && albumIds.length < 400) albumIds.push(item.albumId);
      if (typeof item.id === 'string' && (cursorKey === 'albums' || cursorKey === 'artists') && artistIds.length < 400) {
        artistIds.push(item.id);
      }
    }
    const next = typeof page.nextCursor === 'string' && page.nextCursor.length > 0 ? page.nextCursor : null;
    cursors[cursorKey] = next === cursor ? null : next;
  };

  while (Date.now() < until) {
    await sleep(BROWSE_PACE_MS + randInt(-60, 60));

    switch (step % 8) {
      case 0:
        await fetchPage(
          'GET /tracks',
          `/tracks?limit=50&sort=title${cursors.title ? `&cursor=${cursors.title}` : ''}`,
          'title',
        );
        break;
      case 1:
        await fetchPage(
          'GET /tracks?sort=addedAt',
          `/tracks?limit=50&sort=-addedAt${cursors.addedAt ? `&cursor=${cursors.addedAt}` : ''}`,
          'addedAt',
        );
        break;
      case 2:
        await fetchPage(
          'GET /albums',
          `/albums?limit=50${cursors.albums ? `&cursor=${cursors.albums}` : ''}`,
          'albums',
        );
        break;
      case 3: {
        const albumId = albumIds[randInt(0, Math.max(0, albumIds.length - 1))];
        if (albumId) {
          await client.call('GET /albums/{id}', `/albums/${albumId}`);
          counters.requests += 1;
          await client.call('GET /tracks?albumId=', `/tracks?albumId=${albumId}&limit=50`);
          counters.requests += 1;
        }
        break;
      }
      case 4:
        await fetchPage(
          'GET /artists',
          `/artists?limit=50${cursors.artists ? `&cursor=${cursors.artists}` : ''}`,
          'artists',
        );
        break;
      case 5: {
        const artistId = artistIds[randInt(0, Math.max(0, artistIds.length - 1))];
        if (artistId) {
          await client.call('GET /tracks?artistId=', `/tracks?artistId=${artistId}&limit=50`);
          counters.requests += 1;
        }
        break;
      }
      case 6:
        await client.call('GET /genres', '/genres?limit=25');
        counters.requests += 1;
        break;
      default:
        await client.call('GET /auth/me', '/auth/me');
        counters.requests += 1;
        break;
    }
    step += 1;

    if (Date.now() >= nextPlaylistAt) {
      nextPlaylistAt = Date.now() + 60_000;
      await client.call('GET /playlists', '/playlists?limit=50');
      counters.requests += 1;
      const items = await client.call(
        'GET /playlists/{id}/items',
        `/playlists/${seedFile.playlist.id}/items?limit=200`,
      );
      counters.requests += 1;
      if (items.status === 200) {
        const page = items.json as { items?: { id: string }[] };
        if (Array.isArray(page.items) && page.items.length > 1) itemIds = page.items.map((row) => row.id);
      }
    }

    if (Date.now() >= nextReorderAt && itemIds.length > 2) {
      nextReorderAt = Date.now() + PLAYLIST_EVERY_MS;
      const permutation = [...itemIds];
      const a = randInt(0, permutation.length - 1);
      const b = randInt(0, permutation.length - 1);
      const tmp = permutation[a]!;
      permutation[a] = permutation[b]!;
      permutation[b] = tmp;
      const patched = await client.call(
        'PATCH /playlists/{id}/items',
        `/playlists/${seedFile.playlist.id}/items`,
        {
          method: 'PATCH',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ itemIds: permutation }),
        },
      );
      counters.requests += 1;
      if (patched.status === 200) {
        itemIds = permutation;
        counters.reorders += 1;
      }
    }

    if (!didRefresh && Date.now() >= refreshedAt) {
      didRefresh = true;
      // The shipped access-token TTL (900 s) outlives the 10-minute run, so expiry cannot be
      // observed here; rotate the family once, mid-run, with the endpoint the client uses.
      await client.refresh('midpoint');
    }
  }
}

/** Device C: upload every ~90 s, batched play events (10 / 30 s), a playlist create/edit. */
async function deviceLaptopTwo(
  client: Client,
  seedFile: SeedFile,
  until: number,
  counters: DeviceCounters,
  uploads: UploadOutcome[],
  fixtures: { name: string; bytes: Buffer }[],
): Promise<void> {
  let nextUploadAt = Date.now() + 2_000;
  let nextTelemetryAt = Date.now() + TELEMETRY_EVERY_MS;
  let nextPlaylistAt = Date.now() + 5 * 60_000;
  let uploadIndex = 0;
  const trackIds = seedFile.trackIds;

  while (Date.now() < until) {
    if (Date.now() >= nextUploadAt) {
      nextUploadAt = Date.now() + UPLOAD_EVERY_MS;
      const fixture = fixtures[uploadIndex % fixtures.length]!;
      uploadIndex += 1;
      const extension = fixture.name.slice(fixture.name.lastIndexOf('.'));
      const name =
        fixture.name.replace(/\.[^.]+$/, '') +
        `-laptop2-${String(uploadIndex).padStart(3, '0')}${extension}`;
      const outcome = await uploadFile(
        client,
        name,
        withTrailer(fixture.bytes, `LU${RUN_NONCE}${String(uploadIndex).padStart(4, '0')}`),
      );
      counters.uploads += 1;
      uploads.push(outcome);
      if (outcome.status === 'succeeded' || outcome.status === 'partial') counters.importsDone += 1;
      else throw new Error(`device C upload failed: ${outcome.status} ${outcome.error ?? ''}`);
    }

    if (Date.now() >= nextTelemetryAt) {
      nextTelemetryAt = Date.now() + TELEMETRY_EVERY_MS;
      const events = Array.from({ length: 10 }, () => ({
        eventId: randomUUID(),
        deviceId: client.session?.deviceId ?? randomUUID(),
        trackId: trackIds[randInt(0, Math.max(0, trackIds.length - 1))] ?? seedFile.streamTrack.id,
        startedAt: new Date(Date.now() - randInt(1_000, 200_000)).toISOString(),
        msPlayed: randInt(3_000, 200_000),
        completed: random() > 0.5,
        source: 'desktop' as const,
      }));
      const response = await client.call('POST /playback/events', '/playback/events', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ events }),
      });
      counters.requests += 1;
      if (response.status === 202) counters.playEvents += events.length;
    }

    if (Date.now() >= nextPlaylistAt && trackIds.length > 5) {
      nextPlaylistAt = Date.now() + 5 * 60_000;
      const created = await client.call('POST /playlists', '/playlists', {
        method: 'POST',
        headers: { 'content-type': 'application/json', 'idempotency-key': randomUUID() },
        body: JSON.stringify({ name: `Laptop 2 Mix ${new Date().toISOString().slice(11, 19)}` }),
      });
      counters.requests += 1;
      if (created.status === 201) {
        const playlistId = (created.json as { id: string }).id;
        const start = randInt(0, Math.max(0, trackIds.length - 6));
        const add = await client.call('POST /playlists/{id}/items', `/playlists/${playlistId}/items`, {
          method: 'POST',
          headers: { 'content-type': 'application/json', 'idempotency-key': randomUUID() },
          body: JSON.stringify({ trackIds: trackIds.slice(start, start + 5) }),
        });
        counters.requests += 1;
        const items = (add.json as { items?: { id: string }[] } | null)?.items ?? [];
        if (items.length > 2) {
          await client.call('PATCH /playlists/{id}/items', `/playlists/${playlistId}/items`, {
            method: 'PATCH',
            headers: { 'content-type': 'application/json' },
            body: JSON.stringify({ itemIds: items.map((row) => row.id).reverse() }),
          });
          counters.requests += 1;
        }
        await client.call('PATCH /playlists/{id}', `/playlists/${playlistId}`, {
          method: 'PATCH',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ name: `Laptop 2 Mix ${new Date().toISOString().slice(11, 19)} edited` }),
        });
        counters.requests += 1;
      }
    }

    await sleep(500);
  }
}

/** Phase B: browse reads at the documented rate-limit ceiling (600 authenticated reads/min). */
async function browseBurst(
  clients: Client[],
  seedFile: SeedFile,
  rps: number,
  seconds: number,
  warmupSeconds: number,
): Promise<void> {
  const artistId = seedFile.artistIds[0] ?? '';
  const paths = [
    '/tracks?limit=50',
    '/tracks?limit=50&sort=-addedAt',
    '/albums?limit=50',
    '/artists?limit=50',
    '/tracks?limit=50&sort=album',
    `/tracks?limit=50&artistId=${artistId}`,
  ];
  const albumId = seedFile.albumIds[0] ?? '';
  const intervalMs = 1000 / rps;
  const startedAt = Date.now();
  const deadline = startedAt + (seconds + warmupSeconds) * 1000;
  let issued = 0;
  while (Date.now() < deadline) {
    const inWarmup = Date.now() - startedAt < warmupSeconds * 1000;
    const path = issued % 8 === 7 && albumId ? `/albums/${albumId}` : paths[issued % paths.length]!;
    const client = clients[issued % clients.length]!;
    const key = `GET ${path.split('?')[0] ?? path}`;
    // Warmup requests are still paid for (they spend the rate-limit window) but not recorded.
    if (inWarmup) await client.raw(key, path);
    else await client.call(key, path);
    issued += 1;
    await sleep(startedAt + issued * intervalMs - Date.now());
  }
}

/** Phase C: find the wall. The account-wide read window is the documented 600/min. */
async function rateLimitProbe(client: Client, rps: number, seconds: number): Promise<void> {
  const intervalMs = 1000 / rps;
  const startedAt = Date.now();
  const deadline = startedAt + seconds * 1000;
  let issued = 0;
  while (Date.now() < deadline) {
    await client.call('GET /tracks', '/tracks?limit=50');
    issued += 1;
    await sleep(startedAt + issued * intervalMs - Date.now());
  }
}

// ---------------------------------------------------------------------------------------------
// M3 exit criterion 1 and M4 exit criterion 2
// ---------------------------------------------------------------------------------------------

/**
 * Queries against the seeded catalogue. They are fixed strings, not sampled titles: the point is
 * the p95 of `GET /search` over a ranked catalogue of the configured size, and a generator that invented a new
 * query per request would measure query planning, not ranking. Every one of them matches the
 * SQL-inflated "Bench …" rows the seed leaves behind, so an empty result is a signal that the
 * measurement is not measuring anything.
 */
const SEARCH_QUERIES: {
  kind: string;
  q: string;
  expect?: { field: 'trackTitle' | 'albumTitle' | 'artistName'; value: string };
}[] = [
  { kind: 'title', q: 'Bench Track 12345', expect: { field: 'trackTitle', value: 'Bench Track 12345' } },
  { kind: 'artist', q: 'Bench Artist', expect: { field: 'artistName', value: 'Bench Artist' } },
  { kind: 'album', q: 'Bench Album 42', expect: { field: 'albumTitle', value: 'Bench Album 42' } },
  {
    kind: 'misspelling',
    q: 'Bench Trak 12345',
    expect: { field: 'trackTitle', value: 'Bench Track 12345' },
  },
  { kind: 'two words', q: 'bench track 999', expect: { field: 'trackTitle', value: 'Bench Track 999' } },
];

interface SearchKindProbe {
  kind: string;
  requests: number;
  emptyResults: number;
  /** Queries whose expected row was not in the first three results of its own group. */
  topThreeMisses: number;
  durationsMs: number[];
}

interface SearchProbe {
  requests: number;
  emptyResults: number;
  topThreeMisses: number;
  errors: number;
  rateLimited: number;
  rps: number;
  seconds: number;
  byKind: {
    kind: string;
    requests: number;
    emptyResults: number;
    topThreeMisses: number;
    p50Ms: number;
    p95Ms: number;
    p99Ms: number;
    maxMs: number;
  }[];
}

interface SearchResults {
  tracks?: { title?: string }[];
  albums?: { title?: string }[];
  artists?: { name?: string }[];
}

/** True when the expected row is in the first three of its own group: the M3 criterion's bar. */
function topThreeHit(
  results: SearchResults | null,
  expect: { field: 'trackTitle' | 'albumTitle' | 'artistName'; value: string },
): boolean {
  const wanted = expect.value.toLowerCase();
  if (expect.field === 'trackTitle') {
    return (results?.tracks ?? []).slice(0, 3).some((row) => row.title?.toLowerCase() === wanted);
  }
  if (expect.field === 'albumTitle') {
    return (results?.albums ?? []).slice(0, 3).some((row) => row.title?.toLowerCase() === wanted);
  }
  return (results?.artists ?? []).slice(0, 3).some((row) => row.name?.toLowerCase() === wanted);
}

/** Phase D: `GET /search` at the documented 120/min ceiling (M3 exit criterion 1). */
async function searchPhase(client: Client, rps: number, seconds: number): Promise<SearchProbe> {
  const intervalMs = Math.max(1, Math.round(1000 / rps));
  const startedAt = Date.now();
  const deadline = startedAt + seconds * 1000;
  const kinds = new Map<string, SearchKindProbe>();
  const probe: SearchProbe = {
    requests: 0,
    emptyResults: 0,
    topThreeMisses: 0,
    errors: 0,
    rateLimited: 0,
    rps,
    seconds,
    byKind: [],
  };

  let issued = 0;
  while (Date.now() < deadline) {
    const query = SEARCH_QUERIES[issued % SEARCH_QUERIES.length]!;
    let kind = kinds.get(query.kind);
    if (!kind) {
      kind = { kind: query.kind, requests: 0, emptyResults: 0, topThreeMisses: 0, durationsMs: [] };
      kinds.set(query.kind, kind);
    }
    const path = `/search?q=${encodeURIComponent(query.q)}`;
    const response = await client.call('GET /search', path);
    kind.requests += 1;
    kind.durationsMs.push(response.totalMs);
    probe.requests += 1;
    if (response.status === 429) probe.rateLimited += 1;
    else if (response.status !== 200) probe.errors += 1;
    else {
      const results = response.json as SearchResults | null;
      const hits =
        (results?.tracks?.length ?? 0) +
        (results?.albums?.length ?? 0) +
        (results?.artists?.length ?? 0);
      if (hits === 0) {
        kind.emptyResults += 1;
        probe.emptyResults += 1;
      }
      if (query.expect && !topThreeHit(results, query.expect)) {
        kind.topThreeMisses += 1;
        probe.topThreeMisses += 1;
      }
    }
    issued += 1;
    await sleep(startedAt + issued * intervalMs - Date.now());
  }

  probe.byKind = [...kinds.values()]
    .sort((a, b) => a.kind.localeCompare(b.kind))
    .map((kind) => ({
      kind: kind.kind,
      requests: kind.requests,
      emptyResults: kind.emptyResults,
      topThreeMisses: kind.topThreeMisses,
      p50Ms: round1(percentile(kind.durationsMs, 50)),
      p95Ms: round1(percentile(kind.durationsMs, 95)),
      p99Ms: round1(percentile(kind.durationsMs, 99)),
      maxMs: round1(percentile(kind.durationsMs, 100)),
    }));
  return probe;
}

interface RadioProbe {
  requests: number;
  errors: number;
  rateLimited: number;
  fullLists: number;
  labelledLists: number;
  seedHits: number;
  minItems: number;
  p50Ms: number;
  p95Ms: number;
  p99Ms: number;
  maxMs: number;
  rps: number;
  limit: number;
}

interface RadioItem {
  track?: { id?: string };
  reason?: string;
}

/**
 * Phase E: `GET /recommendations/radio` (M4 exit criterion 2). Rotates real track and album seeds
 * so the ranking work is the same one a client does, and checks the three properties the criterion
 * names besides latency: twenty items, a `reason` on every row, and the seed track excluded.
 */
async function recommendationPhase(
  client: Client,
  seedFile: SeedFile,
  requests: number,
  rps: number,
): Promise<RadioProbe> {
  const intervalMs = Math.max(1, Math.round(1000 / rps));
  const startedAt = Date.now();
  const durations: number[] = [];
  const seeds: { seedType: 'track' | 'album'; seedId: string }[] = [];
  for (let index = 0; index < Math.max(seedFile.trackIds.length, seedFile.albumIds.length); index += 1) {
    const trackId = seedFile.trackIds[index];
    if (trackId) seeds.push({ seedType: 'track', seedId: trackId });
    const albumId = seedFile.albumIds[index];
    if (albumId) seeds.push({ seedType: 'album', seedId: albumId });
  }
  if (seeds.length === 0) throw new Error('recommendation phase: the seed file carries no ids');

  const probe: RadioProbe = {
    requests: 0,
    errors: 0,
    rateLimited: 0,
    fullLists: 0,
    labelledLists: 0,
    seedHits: 0,
    minItems: Number.POSITIVE_INFINITY,
    p50Ms: 0,
    p95Ms: 0,
    p99Ms: 0,
    maxMs: 0,
    rps,
    limit: RADIO_LIMIT,
  };

  for (let issued = 0; issued < requests; issued += 1) {
    const seed = seeds[issued % seeds.length]!;
    const path =
      `/recommendations/radio?seedType=${seed.seedType}&seedId=${seed.seedId}` +
      `&limit=${RADIO_LIMIT}`;
    const response = await client.call('GET /recommendations/radio', path);
    probe.requests += 1;
    durations.push(response.totalMs);
    if (response.status === 429) probe.rateLimited += 1;
    else if (response.status !== 200) probe.errors += 1;
    else {
      const items = ((response.json as { items?: RadioItem[] } | null)?.items ?? []) as RadioItem[];
      probe.minItems = Math.min(probe.minItems, items.length);
      if (items.length === RADIO_LIMIT) probe.fullLists += 1;
      if (items.length > 0 && items.every((item) => typeof item.reason === 'string')) {
        probe.labelledLists += 1;
      }
      if (
        seed.seedType === 'track' &&
        items.some((item) => item.track?.id === seed.seedId)
      ) {
        probe.seedHits += 1;
      }
    }
    await sleep(startedAt + (issued + 1) * intervalMs - Date.now());
  }

  probe.minItems = probe.minItems === Number.POSITIVE_INFINITY ? 0 : probe.minItems;
  probe.p50Ms = round1(percentile(durations, 50));
  probe.p95Ms = round1(percentile(durations, 95));
  probe.p99Ms = round1(percentile(durations, 99));
  probe.maxMs = round1(percentile(durations, 100));
  return probe;
}

// ---------------------------------------------------------------------------------------------
// Browse under import (M3 exit criterion 1, second half)
// ---------------------------------------------------------------------------------------------

interface HeadOfLineEvidence {
  conclusion: string;
  peakPending: number;
  /** Maxima over sampler samples taken inside the browse-under-import window only. */
  windowPeakImportJobsQueued: number;
  windowPeakImportJobsRunning: number;
  windowPeakPgBossCreated: number;
  windowPeakPgBossActive: number;
  windowApiCpuMaxPct: number | null;
  windowWorkerCpuMaxPct: number | null;
  windowPostgresCpuMaxPct: number | null;
  windowSamples: number;
  browseRateLimited: number;
  browseErrors: number;
}

interface BrowseUnderImportProbe {
  filesRequested: number;
  filesAttempted: number;
  enqueued: number;
  succeeded: number;
  failed: number;
  importWindowMs: number;
  enqueueWindowMs: number;
  throughputPerMin: number;
  medianSettleMs: number;
  perFileSettleMs: number[];
  peakPending: number;
  queueTarget: number;
  enqueuePerSecond: number;
  browsePaceMs: number;
  browseRequests: number;
  browseOk: number;
  browseErrors: number;
  browseRateLimited: number;
  browseP50Ms: number;
  browseP95Ms: number;
  browseP99Ms: number;
  browseMaxMs: number;
  browseAllP95Ms: number;
  outcomes: { name: string; importId: string | null; status: string; settleMs: number | null }[];
  headOfLine: HeadOfLineEvidence | null;
}

/**
 * Verdict for the browse-under-import phase (M3 exit criterion 1, second half).
 *
 * A fast browse loop alone never passes: the workload itself must be proven.
 * Every requested file must have been attempted and settled successfully
 * (`succeeded === filesRequested`, `failed === 0` — terminal failures and the
 * `timeout` rows the phase pushes for still-pending imports both count in
 * `failed`), and the import window must be non-zero. Only then does the
 * latency half apply (`browseP95Ms < 250`, nothing refused, no errors),
 * mirroring the search and radio verdicts' `errors === 0` guard. An
 * incomplete attempt (the phase never got through every file — e.g. a dead
 * worker starves the enqueue loop at the pending cap, so only
 * `BUI_QUEUE_TARGET` files are ever attempted) is a miss (`false`), not
 * inconclusive: the deadline expiring with `filesAttempted < filesRequested`
 * means the workload itself was not proven. `null` is reserved for "no
 * browse request ran" (`browseOk === 0`), as for the other phases.
 * Exported so `scripts/load-test.test.ts` pins a worker-less run to a miss.
 */
export function browseUnderImportPass(
  bui: Pick<
    BrowseUnderImportProbe,
    | 'filesRequested'
    | 'filesAttempted'
    | 'succeeded'
    | 'failed'
    | 'importWindowMs'
    | 'browseOk'
    | 'browseP95Ms'
    | 'browseRateLimited'
    | 'browseErrors'
  >,
): boolean | null {
  if (!(bui.browseOk > 0)) {
    return null;
  }
  if (
    bui.filesAttempted !== bui.filesRequested ||
    bui.succeeded + bui.failed !== bui.filesAttempted
  ) {
    return false;
  }
  return (
    bui.succeeded === bui.filesRequested &&
    bui.failed === 0 &&
    bui.importWindowMs > 0 &&
    bui.browseP95Ms < 250 &&
    bui.browseRateLimited === 0 &&
    bui.browseErrors === 0
  );
}

/**
 * Phase F (opt-in): `LOADTEST_BUI_FILES` real files (default 200) are queued through
 * `POST /uploads` -> chunk `PUT` -> `complete` (`poll: false`, so the worker, not this script's
 * serial polling, is the bottleneck) while a browse client issues one browse read every
 * `LOADTEST_BROWSE_PACE_MS` (default 250 ms). Enqueues are paced and the pending count capped
 * (see the `BUI_*` constants) so the shared `auth-read` window does not refuse browse reads.
 * The import window runs from the first enqueue to the last terminal import observed through
 * the batch poll (`GET /imports?ids=`, up to 100 ids per request); browse requests issued
 * before the first enqueue or after the last terminal import are excluded from the probe.
 * `browseP95Ms` is over `200` browse responses only; refused and failed reads are counted
 * separately, never folded into the percentile.
 */
async function browseUnderImportPhase(
  browseClient: Client,
  uploadClient: Client,
  seedFile: SeedFile,
  fixtures: { name: string; bytes: Buffer }[],
): Promise<BrowseUnderImportProbe> {
  if (fixtures.length === 0) throw new Error('browse-under-import: no upload fixtures loaded');
  const startedAt = Date.now();
  const deadline = startedAt + BUI_TIMEOUT_MS;
  const artistId = seedFile.artistIds[0] ?? '';
  const paths = [
    '/tracks?limit=50',
    '/tracks?limit=50&sort=-addedAt',
    '/albums?limit=50',
    '/artists?limit=50',
    '/tracks?limit=50&sort=album',
    `/tracks?limit=50&artistId=${artistId}`,
  ];
  const albumId = seedFile.albumIds[0] ?? '';

  let importWindowStart: number | null = null;
  let lastTerminalAt: number | null = null;
  let stopBrowse = false;
  let browseRequests = 0;
  let browseOk = 0;
  let browseErrors = 0;
  let browseRateLimited = 0;
  const okDurations: number[] = [];
  const allDurations: number[] = [];
  const browseLoop = (async () => {
    let step = 0;
    while (!stopBrowse && Date.now() < deadline) {
      const issuedAt = Date.now();
      const path = step % 8 === 7 && albumId ? `/albums/${albumId}` : paths[step % paths.length]!;
      const response = await browseClient.call(`GET ${path.split('?')[0] ?? path}`, path);
      if (
        importWindowStart !== null &&
        issuedAt >= importWindowStart &&
        (lastTerminalAt === null || issuedAt <= lastTerminalAt)
      ) {
        browseRequests += 1;
        allDurations.push(response.totalMs);
        if (response.status === 200) {
          browseOk += 1;
          okDurations.push(response.totalMs);
        } else if (response.status === 429) browseRateLimited += 1;
        else browseErrors += 1;
      }
      step += 1;
      await sleep(startedAt + step * BROWSE_PACE_MS - Date.now());
    }
  })();

  interface Pending {
    importId: string;
    name: string;
    enqueuedAt: number;
  }
  const pending: Pending[] = [];
  const outcomes: BrowseUnderImportProbe['outcomes'] = [];
  const settleMsList: number[] = [];
  let attempted = 0;
  let enqueued = 0;
  let succeeded = 0;
  let failed = 0;
  let peakPending = 0;
  let firstEnqueuedAt: number | null = null;
  let lastEnqueuedAt: number | null = null;
  let nextEnqueueAt = Date.now();

  const enqueueOne = async (): Promise<void> => {
    attempted += 1;
    const fixture = fixtures[(attempted - 1) % fixtures.length]!;
    const extension = fixture.name.slice(fixture.name.lastIndexOf('.'));
    const name =
      fixture.name.replace(/\.[^.]+$/, '') +
      `-bui-${RUN_NONCE}-${String(attempted).padStart(4, '0')}${extension}`;
    const outcome = await uploadFile(
      uploadClient,
      name,
      withTrailer(fixture.bytes, `BU${RUN_NONCE}${String(attempted).padStart(4, '0')}`),
      { poll: false },
    );
    if (outcome.importId === null) {
      failed += 1;
      outcomes.push({ name, importId: null, status: outcome.status, settleMs: null });
      return;
    }
    const enqueuedAt = Date.now();
    enqueued += 1;
    if (firstEnqueuedAt === null) {
      firstEnqueuedAt = enqueuedAt;
      importWindowStart = enqueuedAt;
    }
    lastEnqueuedAt = enqueuedAt;
    pending.push({ importId: outcome.importId, name, enqueuedAt });
    peakPending = Math.max(peakPending, pending.length);
  };

  const pollPending = async (): Promise<void> => {
    if (pending.length === 0) return;
    const chunks: string[][] = [];
    for (let i = 0; i < pending.length; i += 100) {
      chunks.push(pending.slice(i, i + 100).map((row) => row.importId));
    }
    for (const chunk of chunks) {
      const response = await uploadClient.call('GET /imports/{id}', `/imports?ids=${chunk.join(',')}`);
      if (response.status !== 200) continue;
      const items =
        ((response.json as { items?: { importId: string; status: string }[] } | null)?.items ?? []);
      const byId = new Map(items.map((item) => [item.importId, item.status]));
      const observedAt = Date.now();
      for (let i = pending.length - 1; i >= 0; i -= 1) {
        const row = pending[i]!;
        const status = byId.get(row.importId);
        if (status === 'succeeded' || status === 'partial' || status === 'failed') {
          pending.splice(i, 1);
          const settleMs = observedAt - row.enqueuedAt;
          settleMsList.push(settleMs);
          if (status === 'failed') failed += 1;
          else succeeded += 1;
          lastTerminalAt = observedAt;
          outcomes.push({ name: row.name, importId: row.importId, status, settleMs });
        }
      }
    }
  };

  try {
    while ((attempted < BUI_FILES || pending.length > 0) && Date.now() < deadline) {
      while (attempted < BUI_FILES && pending.length < BUI_QUEUE_TARGET && Date.now() < deadline) {
        await sleep(nextEnqueueAt - Date.now());
        await enqueueOne();
        nextEnqueueAt = Date.now() + Math.round(1000 / BUI_ENQUEUE_PER_SECOND);
      }
      await pollPending();
      if (pending.length > 0) await sleep(BUI_POLL_INTERVAL_MS);
    }
  } finally {
    stopBrowse = true;
    await browseLoop.catch((error: unknown) => {
      uploadClient.metrics.note('browse-under-import-error', String(error));
    });
  }
  if (pending.length > 0) {
    for (const row of pending) {
      failed += 1;
      outcomes.push({ name: row.name, importId: row.importId, status: 'timeout', settleMs: null });
    }
  }

  const importWindowMs =
    firstEnqueuedAt !== null && lastTerminalAt !== null ? lastTerminalAt - firstEnqueuedAt : 0;
  return {
    filesRequested: BUI_FILES,
    filesAttempted: attempted,
    enqueued,
    succeeded,
    failed,
    importWindowMs,
    enqueueWindowMs:
      firstEnqueuedAt !== null && lastEnqueuedAt !== null ? lastEnqueuedAt - firstEnqueuedAt : 0,
    throughputPerMin: importWindowMs > 0 ? round1(succeeded / (importWindowMs / 60_000)) : 0,
    medianSettleMs: Math.round(percentile(settleMsList, 50)),
    perFileSettleMs: settleMsList,
    peakPending,
    queueTarget: BUI_QUEUE_TARGET,
    enqueuePerSecond: BUI_ENQUEUE_PER_SECOND,
    browsePaceMs: BROWSE_PACE_MS,
    browseRequests,
    browseOk,
    browseErrors,
    browseRateLimited,
    browseP50Ms: round1(percentile(okDurations, 50)),
    browseP95Ms: round1(percentile(okDurations, 95)),
    browseP99Ms: round1(percentile(okDurations, 99)),
    browseMaxMs: round1(percentile(okDurations, 100)),
    browseAllP95Ms: round1(percentile(allDurations, 95)),
    outcomes,
    headOfLine: null,
  };
}

// ---------------------------------------------------------------------------------------------
// Server-side sampling
// ---------------------------------------------------------------------------------------------

interface ServiceSample {
  name: string;
  cpuP50Pct: number;
  cpuP95Pct: number;
  cpuMaxPct: number;
  memP95Bytes: number;
  memMaxBytes: number;
  memMaxPctOfLimit: number;
  samples: number;
  cpuSamples: number[];
  memSamples: number[];
}

interface ServerSamples {
  docker: Record<string, ServiceSample>;
  pg: {
    samples: number;
    peakConnections: number;
    peakActive: number;
    peakWaiting: number;
    peakIdleInTransaction: number;
    peakByApplication: Record<string, number>;
  };
  queue: {
    samples: number;
    peakCreated: number;
    peakActive: number;
    peakRetry: number;
    peakFailed: number;
    createdHistory: number[];
    activeHistory: number[];
  };
  importJobs: {
    samples: number;
    peakQueued: number;
    peakRunning: number;
    queuedHistory: number[];
    runningHistory: number[];
  };
  restarts: Record<string, { restartCount: number; oomKilled: boolean; running: boolean }>;
  /** Wall time the sampler covered: the device phase, the burst and the probe. */
  samplingWindowMs: number;
}

function parseDockerSize(value: string): number {
  const match = /^([\d.]+)\s*([KMG]i?B)$/i.exec(value.trim());
  if (!match) return 0;
  const amount = Number(match[1]);
  const unit = match[2]!.toUpperCase();
  const factor = unit.startsWith('K')
    ? 1024
    : unit.startsWith('M')
      ? 1024 ** 2
      : unit.startsWith('G')
        ? 1024 ** 3
        : 1;
  return Math.round(amount * factor);
}

async function dockerJson(args: string[]): Promise<string | null> {
  return new Promise((done) => {
    const child = spawn('docker', args, { stdio: ['ignore', 'pipe', 'pipe'] });
    let out = '';
    child.stdout.on('data', (chunk: Buffer) => {
      out += chunk.toString('utf8');
    });
    child.on('error', () => done(null));
    child.once('exit', (code) => done(code === 0 ? out : null));
  });
}

function containerNames(project: string): string[] {
  return [`${project}-api-1`, `${project}-worker-1`, `${project}-postgres-1`];
}

async function sampleDocker(project: string, samples: Record<string, ServiceSample>): Promise<void> {
  const output = await dockerJson([
    'stats',
    '--no-stream',
    '--no-trunc',
    '--format',
    '{{json .}}',
    ...containerNames(project),
  ]);
  if (!output) return;
  for (const line of output.split('\n')) {
    if (!line.trim()) continue;
    let row: { Name?: string; CPUPerc?: string; MemUsage?: string };
    try {
      row = JSON.parse(line) as typeof row;
    } catch {
      continue;
    }
    if (!row.Name) continue;
    const [usedRaw] = (row.MemUsage ?? '').split('/');
    const used = parseDockerSize(usedRaw ?? '');
    const cpu = Number((row.CPUPerc ?? '0').replace('%', ''));
    const existing = samples[row.Name] ?? {
      name: row.Name,
      cpuP50Pct: 0,
      cpuP95Pct: 0,
      cpuMaxPct: 0,
      memP95Bytes: 0,
      memMaxBytes: 0,
      memMaxPctOfLimit: 0,
      samples: 0,
      cpuSamples: [],
      memSamples: [],
    };
    existing.samples += 1;
    existing.cpuSamples.push(Number.isFinite(cpu) ? cpu : 0);
    existing.memSamples.push(used);
    samples[row.Name] = existing;
  }
  for (const sample of Object.values(samples)) {
    sample.cpuP50Pct = round1(percentile(sample.cpuSamples, 50));
    sample.cpuP95Pct = round1(percentile(sample.cpuSamples, 95));
    sample.cpuMaxPct = round1(percentile(sample.cpuSamples, 100));
    sample.memP95Bytes = Math.round(percentile(sample.memSamples, 95));
    sample.memMaxBytes = Math.max(...sample.memSamples, 0);
    sample.memMaxPctOfLimit = round1((sample.memMaxBytes / MEM_LIMIT_BYTES) * 100);
  }
}

interface PgRow {
  total: number;
  active: number;
  waiting: number;
  idle_in_transaction: number;
  api_conns: number;
  worker_conns: number;
  other_conns: number;
}

async function samplePg(sql: Sql, peak: ServerSamples['pg']): Promise<void> {
  const rows = await sql<PgRow[]>`
    SELECT
      count(*)::int AS total,
      count(*) FILTER (WHERE state = 'active')::int AS active,
      count(*) FILTER (WHERE wait_event_type = 'Lock')::int AS waiting,
      count(*) FILTER (WHERE state LIKE 'idle in transaction%')::int AS idle_in_transaction,
      count(*) FILTER (WHERE application_name = 'berrydisco-api')::int AS api_conns,
      count(*) FILTER (WHERE application_name = 'berrydisco-worker')::int AS worker_conns,
      count(*) FILTER (
        WHERE application_name NOT IN ('berrydisco-api', 'berrydisco-worker')
      )::int AS other_conns
    FROM pg_stat_activity
    WHERE datname = current_database()
  `;
  const row = rows[0];
  if (!row) return;
  peak.samples += 1;
  peak.peakConnections = Math.max(peak.peakConnections, row.total);
  peak.peakActive = Math.max(peak.peakActive, row.active);
  peak.peakWaiting = Math.max(peak.peakWaiting, row.waiting);
  peak.peakIdleInTransaction = Math.max(peak.peakIdleInTransaction, row.idle_in_transaction);
  peak.peakByApplication['berrydisco-api'] = Math.max(
    peak.peakByApplication['berrydisco-api'] ?? 0,
    row.api_conns,
  );
  peak.peakByApplication['berrydisco-worker'] = Math.max(
    peak.peakByApplication['berrydisco-worker'] ?? 0,
    row.worker_conns,
  );
  peak.peakByApplication.other = Math.max(peak.peakByApplication.other ?? 0, row.other_conns);
}

async function sampleQueue(
  sql: Sql,
  peak: ServerSamples['queue'],
  jobs: ServerSamples['importJobs'],
): Promise<void> {
  try {
    const rows = await sql<{ state: string; count: number }[]>`
      SELECT state, count(*)::int AS count FROM pgboss.job GROUP BY state
    `;
    const byState = new Map(rows.map((row) => [row.state, Number(row.count)]));
    peak.samples += 1;
    peak.createdHistory.push(byState.get('created') ?? 0);
    peak.activeHistory.push(byState.get('active') ?? 0);
    peak.peakCreated = Math.max(peak.peakCreated, byState.get('created') ?? 0);
    peak.peakActive = Math.max(peak.peakActive, byState.get('active') ?? 0);
    peak.peakRetry = Math.max(peak.peakRetry, byState.get('retry') ?? 0);
    peak.peakFailed = Math.max(peak.peakFailed, byState.get('failed') ?? 0);
  } catch {
    // The pg-boss schema is created by the API at boot; a probe before that is not a failure.
  }
  try {
    const rows = await sql<{ queued: number; running: number }[]>`
      SELECT
        count(*) FILTER (WHERE status = 'queued')::int AS queued,
        count(*) FILTER (WHERE status = 'running')::int AS running
      FROM import_jobs
    `;
    jobs.samples += 1;
    jobs.queuedHistory.push(Number(rows[0]?.queued ?? 0));
    jobs.runningHistory.push(Number(rows[0]?.running ?? 0));
    jobs.peakQueued = Math.max(jobs.peakQueued, Number(rows[0]?.queued ?? 0));
    jobs.peakRunning = Math.max(jobs.peakRunning, Number(rows[0]?.running ?? 0));
  } catch {
    // same
  }
}

async function collectRestarts(
  project: string,
): Promise<Record<string, { restartCount: number; oomKilled: boolean; running: boolean }>> {
  const out: Record<string, { restartCount: number; oomKilled: boolean; running: boolean }> = {};
  for (const name of containerNames(project)) {
    const raw = await dockerJson([
      'inspect',
      '--format',
      '{{.RestartCount}} {{.State.OOMKilled}} {{.State.Running}} {{.State.ExitCode}}',
      name,
    ]);
    if (!raw) {
      out[name] = { restartCount: -1, oomKilled: false, running: false };
      continue;
    }
    const [countRaw, oomRaw, runningRaw] = raw.trim().split(/\s+/);
    out[name] = {
      restartCount: Number(countRaw ?? -1),
      oomKilled: oomRaw === 'true',
      running: runningRaw === 'true',
    };
  }
  return out;
}

// ---------------------------------------------------------------------------------------------
// Run
// ---------------------------------------------------------------------------------------------

interface RunReport {
  mode: 'run';
  startedAt: string;
  finishedAt: string;
  baseUrl: string;
  database: string | null;
  environment: Record<string, string | number>;
  seed: SeedFile;
  phases: Record<string, unknown>;
  catalogue: { seededTracks: number; tracksAtEnd: number; realImportsDuringRun: number };
  endpoints: Record<Phase, Record<string, unknown>>;
  browseUnderImport: BrowseUnderImportProbe | null;
  search: SearchProbe;
  recommendations: RadioProbe;
  stream: StreamStats & {
    ttfbP50Ms: number;
    ttfbP95Ms: number;
    ttfbP99Ms: number;
    deliveryP50Ms: number;
    deliveryP95Ms: number;
    deliveryP99Ms: number;
    underrunPct: number;
    realtimeSpeedup: number;
  };
  devices: { desktop: DeviceCounters; laptop: DeviceCounters; laptopTwo: DeviceCounters };
  server: ServerSamples;
  imports: {
    attempted: number;
    succeeded: number;
    failed: number;
    perImportMs: number[];
    outcomes: UploadOutcome[];
  };
  verdicts: { target: string; source: string; measured: string; pass: boolean | null }[];
  notes: string[];
}

async function run(): Promise<RunReport> {
  const seedFile = JSON.parse(await readFile(SEED_JSON, 'utf8')) as SeedFile;
  const metrics = new Metrics();
  const desktop = await login(metrics, 'desktop', 'load-test-desktop', 'desktop');
  const laptop = await login(metrics, 'laptop', 'load-test-laptop', 'desktop');
  const laptopTwo = await login(metrics, 'laptopTwo', 'load-test-laptop-2', 'desktop');

  const server: ServerSamples = {
    docker: {},
    pg: {
      samples: 0,
      peakConnections: 0,
      peakActive: 0,
      peakWaiting: 0,
      peakIdleInTransaction: 0,
      peakByApplication: {},
    },
    queue: {
      samples: 0,
      peakCreated: 0,
      peakActive: 0,
      peakRetry: 0,
      peakFailed: 0,
      createdHistory: [],
      activeHistory: [],
    },
    importJobs: {
      samples: 0,
      peakQueued: 0,
      peakRunning: 0,
      queuedHistory: [],
      runningHistory: [],
    },
    restarts: {},
    samplingWindowMs: 0,
  };
  const sqlSampler = DATABASE_URL
    ? createSql(DATABASE_URL, { max: 2, applicationName: 'berrydisco-loadtest-sampler' })
    : null;

  const fixtures = await Promise.all(
    ['02-mp3-track.mp3', '04-untagged.mp3', '05-second-track.flac'].map(async (name) => ({
      name,
      bytes: await readFile(join(FIXTURE_DIR, name)),
    })),
  );

  const stream: StreamStats = {
    bytesReceived: 0,
    underruns: 0,
    stallMs: 0,
    seeks: 0,
    requests: 0,
    ttfbMs: [],
    deliveryMs: [],
    deliveryBytes: 0,
    pacingBudgetMs: STREAM_CHUNK_MS,
    firstResponseAt: null,
  };
  const counters = { desktop: newCounters(), laptop: newCounters(), laptopTwo: newCounters() };
  const uploads: UploadOutcome[] = [];

  const runStartMs = Date.now();
  const startedAt = new Date(runStartMs);
  const until = runStartMs + DURATION_MS;
  log(
    `three-device load: ${Math.round(DURATION_MS / 1000)} s, browse pace ${BROWSE_PACE_MS} ms, ` +
      `upload every ${Math.round(UPLOAD_EVERY_MS / 1000)} s, stream chunk ${STREAM_CHUNK_MS} ms`,
  );

  let sampling = true;
  const sampler = (async () => {
    while (sampling) {
      await sampleDocker(DOCKER_PROJECT, server.docker).catch(() => undefined);
      if (sqlSampler) {
        await samplePg(sqlSampler, server.pg).catch(() => undefined);
        await sampleQueue(sqlSampler, server.queue, server.importJobs).catch(() => undefined);
      }
      await sleep(SAMPLE_EVERY_MS);
    }
  })();

  metrics.phase = 'devices';
  let deviceErrors: string[] = [];
  let devicePhaseMs = 0;
  let burstMs = 0;
  let searchMs = 0;
  let recommendMs = 0;
  let probeMs = 0;
  let browseUnderImportMs = 0;
  let browseUnderImportProbe: BrowseUnderImportProbe | null = null;
  let searchProbe: SearchProbe = {
    requests: 0,
    emptyResults: 0,
    topThreeMisses: 0,
    errors: 0,
    rateLimited: 0,
    rps: SEARCH_RPS,
    seconds: SEARCH_SECONDS,
    byKind: [],
  };
  let radioProbe: RadioProbe = {
    requests: 0,
    errors: 0,
    rateLimited: 0,
    fullLists: 0,
    labelledLists: 0,
    seedHits: 0,
    minItems: 0,
    p50Ms: 0,
    p95Ms: 0,
    p99Ms: 0,
    maxMs: 0,
    rps: RADIO_RPS,
    limit: RADIO_LIMIT,
  };

  // Window-scoped sampler snapshot for the browse-under-import evidence (F4): the
  // sampler's run-wide peaks would attribute earlier phases (devices, search, radio)
  // to the import window in a combined `--run --browse-under-import` run, so the
  // sample counts are recorded at the phase boundary and the window maxima are
  // computed over the histories between the two snapshots. The end snapshot is taken
  // immediately after the phase, before the probe runs.
  interface SamplerSnapshot {
    dockerCounts: Record<string, number>;
    queueSamples: number;
    importJobsSamples: number;
  }
  const samplerSnapshot = (): SamplerSnapshot => ({
    dockerCounts: Object.fromEntries(
      Object.entries(server.docker).map(([name, sample]) => [name, sample.cpuSamples.length]),
    ),
    queueSamples: server.queue.samples,
    importJobsSamples: server.importJobs.samples,
  });
  let buiWindowStart: SamplerSnapshot | null = null;
  let buiWindowEnd: SamplerSnapshot | null = null;

  if (BROWSE_UNDER_IMPORT_ONLY) {
    metrics.phase = 'browse-under-import';
    log(
      `browse-under-import only: ${BUI_FILES} files queued at ${BUI_ENQUEUE_PER_SECOND}/s ` +
        `(pending target ${BUI_QUEUE_TARGET}) while browsing every ${BROWSE_PACE_MS} ms`,
    );
    const buiStartedAt = Date.now();
    buiWindowStart = samplerSnapshot();
    browseUnderImportProbe = await browseUnderImportPhase(laptop, laptopTwo, seedFile, fixtures);
    buiWindowEnd = samplerSnapshot();
    browseUnderImportMs = Date.now() - buiStartedAt;
  } else {
    const devices = await Promise.allSettled([
      deviceDesktop(desktop, seedFile, until, stream, counters.desktop),
      deviceLaptop(laptop, seedFile, until, counters.laptop),
      deviceLaptopTwo(laptopTwo, seedFile, until, counters.laptopTwo, uploads, fixtures),
    ]);
    const labels = ['desktop', 'laptop', 'laptopTwo'];
    deviceErrors = devices
      .map((result, index) =>
        result.status === 'rejected' ? `${labels[index]}: ${String(result.reason)}` : null,
      )
      .filter((value): value is string => value !== null);
    for (const error of deviceErrors) metrics.note('device-error', error);
    devicePhaseMs = Date.now() - (until - DURATION_MS);

    metrics.phase = 'burst';
    log(
      `browse burst: ${BURST_RPS} rps for ${BURST_SECONDS} s (${BURST_WARMUP_SECONDS} s warmup discarded) — ` +
        `the ceiling of the documented 600 authenticated reads/min per account`,
    );
    const burstStartedAt = Date.now();
    await browseBurst([desktop, laptop, laptopTwo], seedFile, BURST_RPS, BURST_SECONDS, BURST_WARMUP_SECONDS);
    burstMs = Date.now() - burstStartedAt;

    // Order matters: `GET /search` has its own 120/min bucket, so it cannot inherit the burst's
    // `auth-read` window; running it for two minutes also lets that window expire, which is what
    // lets the radio phase (which shares `auth-read`) start clean. The probe stays last because it
    // spends the window on purpose.
    metrics.phase = 'search';
    log(
      `search: ${SEARCH_RPS} rps for ${SEARCH_SECONDS} s — the contract allows 120/min ` +
        `(API.md §11), padded just under so the fixed window cannot 429`,
    );
    const searchStartedAt = Date.now();
    searchProbe = await searchPhase(desktop, SEARCH_RPS, SEARCH_SECONDS);
    searchMs = Date.now() - searchStartedAt;

    metrics.phase = 'recommend';
    log(`recommendations: ${RADIO_REQUESTS} radio requests at ${RADIO_RPS} rps, limit ${RADIO_LIMIT}`);
    const recommendStartedAt = Date.now();
    radioProbe = await recommendationPhase(desktop, seedFile, RADIO_REQUESTS, RADIO_RPS);
    recommendMs = Date.now() - recommendStartedAt;

    if (BROWSE_UNDER_IMPORT) {
      metrics.phase = 'browse-under-import';
      log(
        `browse-under-import: ${BUI_FILES} files queued at ${BUI_ENQUEUE_PER_SECOND}/s ` +
          `(pending target ${BUI_QUEUE_TARGET}) while browsing every ${BROWSE_PACE_MS} ms`,
      );
      const buiStartedAt = Date.now();
      buiWindowStart = samplerSnapshot();
      browseUnderImportProbe = await browseUnderImportPhase(laptop, laptopTwo, seedFile, fixtures);
      buiWindowEnd = samplerSnapshot();
      browseUnderImportMs = Date.now() - buiStartedAt;
    }

    metrics.phase = 'probe';
    log(`rate-limit probe: ${PROBE_RPS} rps for ${PROBE_SECONDS} s (expected to cross the documented window)`);
    const probeStartedAt = Date.now();
    await rateLimitProbe(desktop, PROBE_RPS, PROBE_SECONDS);
    probeMs = Date.now() - probeStartedAt;
  }
  sampling = false;
  await sampler;
  server.samplingWindowMs = Date.now() - (until - DURATION_MS);

  server.restarts = await collectRestarts(DOCKER_PROJECT);
  if (browseUnderImportProbe) {
    const windowSlice = (values: number[], start?: number, end?: number): number[] =>
      values.slice(start ?? 0, end);
    const windowMaxOf = (values: number[]): number =>
      values.length > 0 ? Math.max(...values) : 0;
    const cpuWindowMaxFor = (fragment: string): number | null => {
      const sample = Object.values(server.docker).find((row) => row.name.includes(fragment));
      if (!sample) return null;
      const slice = windowSlice(
        sample.cpuSamples,
        buiWindowStart?.dockerCounts[sample.name] ?? 0,
        buiWindowEnd?.dockerCounts[sample.name],
      );
      return slice.length > 0 ? round1(Math.max(...slice)) : null;
    };
    const probe = browseUnderImportProbe;
    probe.headOfLine = {
      conclusion:
        probe.browseRateLimited > 0
          ? `browse reads were refused by the shared auth-read window (${probe.browseRateLimited} x 429) during the import window`
          : probe.browseP95Ms >= 250
            ? `browse p95 ${probe.browseP95Ms} ms exceeded the 250 ms target while imports were pending (peak pending ${probe.peakPending})`
            : `no browse-visible head-of-line blocking: browse p95 ${probe.browseP95Ms} ms at ${probe.browsePaceMs} ms pace, peak pending ${probe.peakPending}, ${probe.browseErrors} errors, ${probe.browseRateLimited} x 429`,
      peakPending: probe.peakPending,
      windowPeakImportJobsQueued: windowMaxOf(
        windowSlice(
          server.importJobs.queuedHistory,
          buiWindowStart?.importJobsSamples ?? 0,
          buiWindowEnd?.importJobsSamples,
        ),
      ),
      windowPeakImportJobsRunning: windowMaxOf(
        windowSlice(
          server.importJobs.runningHistory,
          buiWindowStart?.importJobsSamples ?? 0,
          buiWindowEnd?.importJobsSamples,
        ),
      ),
      windowPeakPgBossCreated: windowMaxOf(
        windowSlice(
          server.queue.createdHistory,
          buiWindowStart?.queueSamples ?? 0,
          buiWindowEnd?.queueSamples,
        ),
      ),
      windowPeakPgBossActive: windowMaxOf(
        windowSlice(
          server.queue.activeHistory,
          buiWindowStart?.queueSamples ?? 0,
          buiWindowEnd?.queueSamples,
        ),
      ),
      windowApiCpuMaxPct: cpuWindowMaxFor('-api-'),
      windowWorkerCpuMaxPct: cpuWindowMaxFor('-worker-'),
      windowPostgresCpuMaxPct: cpuWindowMaxFor('-postgres-'),
      windowSamples: Math.max(
        0,
        (buiWindowEnd?.importJobsSamples ?? 0) - (buiWindowStart?.importJobsSamples ?? 0),
      ),
      browseRateLimited: probe.browseRateLimited,
      browseErrors: probe.browseErrors,
    };
  }
  let catalogueTracks = seedFile.totalTracks;
  if (sqlSampler) {
    const rows = await sqlSampler<{ count: number }[]>`
      SELECT count(*)::int AS count FROM tracks
    `.catch(() => []);
    catalogueTracks = Number(rows[0]?.count ?? catalogueTracks);
    await sqlSampler.end({ timeout: 5 }).catch(() => undefined);
  }

  const finishedAt = new Date();
  const endpointSummary = metrics.summary();

  const burstTracks = metrics.endpoint('burst', 'GET /tracks');
  const burstAlbums = metrics.endpoint('burst', 'GET /albums');
  const burstArtists = metrics.endpoint('burst', 'GET /artists');
  const browseP95 = Math.max(
    burstTracks ? percentile(burstTracks.durationsMs, 95) : 0,
    burstAlbums ? percentile(burstAlbums.durationsMs, 95) : 0,
    burstArtists ? percentile(burstArtists.durationsMs, 95) : 0,
  );
  const probeStats = metrics.endpoint('probe', 'GET /tracks');
  const searchP95 = Math.max(0, ...searchProbe.byKind.map((kind) => kind.p95Ms));

  const deliveryP50 = percentile(stream.deliveryMs, 50);
  const streamSummary = {
    ...stream,
    ttfbP50Ms: round1(percentile(stream.ttfbMs, 50)),
    ttfbP95Ms: round1(percentile(stream.ttfbMs, 95)),
    ttfbP99Ms: round1(percentile(stream.ttfbMs, 99)),
    deliveryP50Ms: round1(deliveryP50),
    deliveryP95Ms: round1(percentile(stream.deliveryMs, 95)),
    deliveryP99Ms: round1(percentile(stream.deliveryMs, 99)),
    underrunPct: stream.requests === 0 ? 0 : round1((stream.underruns / stream.requests) * 100),
    // How much faster than realtime one paced Range is delivered: 1.0 would mean the buffer
    // fills exactly as fast as playback drains it, i.e. the point where stalls begin.
    realtimeSpeedup: deliveryP50 > 0 ? round1(STREAM_CHUNK_MS / deliveryP50) : 0,
  };

  const importDurations = uploads.map((row) => Math.round(row.wallMs));
  const importSucceeded = uploads.filter(
    (row) => row.status === 'succeeded' || row.status === 'partial',
  ).length;

  const verdicts: RunReport['verdicts'] = [
    {
      target: `Library browse p95 < 150 ms @ ${CATALOGUE_LABEL} tracks`,
      source: 'docs/product/ROADMAP.md M1 exit criterion 8; PRODUCT_SPEC.md §10.1',
      measured:
        `worst of GET /tracks, /albums, /artists p95 = ${round1(browseP95)} ms over ${BURST_SECONDS} s at ` +
        `${BURST_RPS} rps. The documented 50 rps for 60 s cannot be issued: API.md §11 allows 600 ` +
        `authenticated reads/min per account, so ${BURST_RPS} rps is the ceiling`,
      pass: burstTracks || burstAlbums || burstArtists ? browseP95 < 150 : null,
    },
    {
      target: 'Stream start TTFB p95 < 300 ms on LAN',
      source: 'docs/product/ROADMAP.md M1 exit criterion 4; PRODUCT_SPEC.md §10.1',
      measured:
        `p95 TTFB ${round1(percentile(stream.ttfbMs, 95))} ms over ${stream.requests} Range requests on ` +
        `loopback (no LAN hop, so this is a floor rather than the LAN number the target names)`,
      pass: stream.ttfbMs.length > 0 ? percentile(stream.ttfbMs, 95) < 300 : null,
    },
    {
      target: 'Import throughput > 40 tracks/min on a Raspberry Pi 5',
      source: 'PRODUCT_SPEC.md §10.1 (secondary reference host)',
      measured:
        importDurations.length === 0
          ? 'no import ran during the load phase'
          : `${importSucceeded}/${uploads.length} uploads settled during the 10-minute load, median ` +
            `${percentile(importDurations, 50)} ms per file end to end (upload + worker import) on this ` +
            `host, which is not a Pi 5`,
      pass: null,
    },
    {
      target: `Search p95 < 200 ms @ ${CATALOGUE_LABEL} tracks (M3 exit criterion 1)`,
      source: 'docs/product/ROADMAP.md M3 exit criterion 1; PRODUCT_SPEC.md §10.1',
      measured:
        searchProbe.requests === 0
          ? 'no search request ran'
          : `worst query-kind p95 = ${searchP95} ms over ${searchProbe.requests} \`GET /search\` ` +
            `requests at ${searchProbe.rps} rps for ${searchProbe.seconds} s (the contract allows ` +
            `120/min, API.md §11); ${searchProbe.emptyResults} empty results, ` +
            `${searchProbe.topThreeMisses} top-3 misses, ` +
            `${searchProbe.errors} errors, ${searchProbe.rateLimited} × 429. Breakout: ` +
            searchProbe.byKind
              .map((kind) => `${kind.kind} ${kind.p95Ms} ms (n=${kind.requests})`)
              .join(', '),
      pass:
        searchProbe.requests > 0 &&
        searchProbe.errors === 0 &&
        searchProbe.rateLimited === 0 &&
        searchProbe.topThreeMisses === 0
          ? searchP95 < 200
          : null,
    },
    {
      target: 'Radio p95 < 300 ms, 20 items each with a reason, seed excluded (M4 exit criterion 2)',
      source: 'docs/product/ROADMAP.md M4 exit criterion 2',
      measured:
        radioProbe.requests === 0
          ? 'no radio request ran'
          : `p95 ${radioProbe.p95Ms} ms over ${radioProbe.requests} requests at ${radioProbe.rps} rps; ` +
            `${radioProbe.fullLists}/${radioProbe.requests} returned ${RADIO_LIMIT} items ` +
            `(min ${radioProbe.minItems}), ${radioProbe.labelledLists}/${radioProbe.requests} labelled ` +
            `every row, ${radioProbe.seedHits} seed hits, ${radioProbe.errors} errors, ` +
            `${radioProbe.rateLimited} × 429`,
      pass:
        radioProbe.requests > 0 &&
        radioProbe.errors === 0 &&
        radioProbe.rateLimited === 0 &&
        radioProbe.seedHits === 0
          ? radioProbe.p95Ms < 300 &&
            radioProbe.fullLists === radioProbe.requests &&
            radioProbe.labelledLists === radioProbe.requests
          : null,
    },
    {
      target: 'compose up -> first play under 5 minutes (M2 criterion 3)',
      source: 'docs/product/ROADMAP.md M2 exit criterion 3',
      measured:
        'operator measurement, not the documented procedure: on a fresh stack with empty volumes and ' +
        'the image already pulled, `docker compose up -d` returned and GET /health answered 200 after ' +
        '12 s (earlier starts on this host: 17 s and 22 s). `phases.firstStreamMs` is the offset from ' +
        'the load run starting to the first streamed byte, which includes a login and a real 3.8 MB ' +
        'upload+import. M2 criterion 3 asks for a person following only DEPLOYMENT.md §2, three ' +
        'attempts, median, up to the first audio frame in the desktop client: NOT measured here',
      pass: null,
    },
  ];

  if (browseUnderImportProbe) {
    const bui = browseUnderImportProbe;
    verdicts.push({
      target: `Browse p95 < 250 ms while ${bui.filesRequested} files are importing (M3 exit criterion 1, second half)`,
      source: 'docs/product/ROADMAP.md M3 exit criterion 1',
      measured:
        `browse p95 ${bui.browseP95Ms} ms (p50 ${bui.browseP50Ms} ms, max ${bui.browseMaxMs} ms) over ` +
        `${bui.browseOk} ok of ${bui.browseRequests} browse requests at ${bui.browsePaceMs} ms pace ` +
        `during an import window of ${bui.importWindowMs} ms; ${bui.succeeded}/${bui.filesRequested} ` +
        `files imported (${bui.throughputPerMin}/min, median settle ${bui.medianSettleMs} ms, peak ` +
        `pending ${bui.peakPending}); ${bui.browseRateLimited} x 429, ${bui.browseErrors} errors. ` +
        `${bui.headOfLine?.conclusion ?? ''}`,
      pass: browseUnderImportPass(bui),
    });
  }

  return {
    mode: 'run',
    startedAt: startedAt.toISOString(),
    finishedAt: finishedAt.toISOString(),
    baseUrl: BASE,
    database: DATABASE_URL ? DATABASE_URL.replace(/:[^:@/]*@/, ':***@') : null,
    environment: {
      durationMs: DURATION_MS,
      browsePaceMs: BROWSE_PACE_MS,
      burstRps: BURST_RPS,
      burstSeconds: BURST_SECONDS,
      burstWarmupSeconds: BURST_WARMUP_SECONDS,
      probeRps: PROBE_RPS,
      probeSeconds: PROBE_SECONDS,
      streamChunkMs: STREAM_CHUNK_MS,
      uploadEveryMs: UPLOAD_EVERY_MS,
      seekEveryMs: SEEK_EVERY_MS,
      playlistEveryMs: PLAYLIST_EVERY_MS,
      telemetryEveryMs: TELEMETRY_EVERY_MS,
      memLimitBytes: MEM_LIMIT_BYTES,
      dockerProject: DOCKER_PROJECT,
      browseUnderImport: BROWSE_UNDER_IMPORT ? 1 : 0,
      browseUnderImportOnly: BROWSE_UNDER_IMPORT_ONLY ? 1 : 0,
      buiFiles: BUI_FILES,
      buiQueueTarget: BUI_QUEUE_TARGET,
      buiEnqueuePerSecond: BUI_ENQUEUE_PER_SECOND,
      buiPollIntervalMs: BUI_POLL_INTERVAL_MS,
      buiTimeoutMs: BUI_TIMEOUT_MS,
      seed: Number(process.env.LOADTEST_SEED ?? 20261207),
      node: process.version,
    },
    seed: seedFile,
    phases: {
      devicesMs: devicePhaseMs,
      burstMs,
      searchMs,
      recommendMs,
      browseUnderImportMs,
      probeMs,
      deviceErrors,
      firstStreamMs:
        stream.firstResponseAt === null ? null : stream.firstResponseAt - runStartMs,
    },
    catalogue: {
      seededTracks: seedFile.totalTracks,
      tracksAtEnd: catalogueTracks,
      realImportsDuringRun: importSucceeded,
    },
    endpoints: endpointSummary,
    browseUnderImport: browseUnderImportProbe,
    search: searchProbe,
    recommendations: radioProbe,
    stream: streamSummary,
    devices: counters,
    server,
    imports: {
      attempted: uploads.length,
      succeeded: importSucceeded,
      failed: uploads.length - importSucceeded,
      perImportMs: importDurations,
      outcomes: uploads,
    },
    verdicts,
    notes: [
      `the ${INFLATE_TO}-track catalogue is real imports plus SQL-inflated rows whose file_path ("Bench Artist/…") does not exist on disk; see seed.notes`,
      'browse numbers answer the documented p95 at the highest rate the API allows, not at the 50 rps PRODUCT_SPEC §10.1 names',
      'the generator talks over loopback TCP; there is no LAN hop, so TTFB here is a floor',
      'a stream stall means the Range arrived later than playback would have consumed it at the file bitrate',
      `probe phase: ${probeStats?.rateLimited ?? 0} 429 responses with Retry-After ${JSON.stringify([...(probeStats?.retryAfter ?? [])])}`,
    ],
  };
}

// ---------------------------------------------------------------------------------------------
// Entry point
// ---------------------------------------------------------------------------------------------

function modeFromArgv(argv: string[]): Mode {
  if (argv.includes('--seed')) return 'seed';
  if (argv.includes('--run')) return 'run';
  throw new Error(
    'usage: tsx scripts/load-test.ts --seed | --run [--browse-under-import | --browse-under-import-only] (see docs/qa/LOAD_TEST.md)',
  );
}

// Direct-run guard: `scripts/load-test.test.ts` imports the pure verdict
// helpers above, so the entry point (credentials, mode, the run itself) only
// fires when this file is the process entry, never on import.
const IS_DIRECT_RUN =
  process.argv[1] !== undefined && resolve(process.argv[1]) === fileURLToPath(import.meta.url);

if (IS_DIRECT_RUN) {
  if (!EMAIL || !PASSWORD) {
    throw new Error('LOADTEST_EMAIL/LOADTEST_PASSWORD (or ADMIN_EMAIL/ADMIN_PASSWORD) must be set');
  }

  const mode = modeFromArgv(process.argv.slice(2));
  const result = mode === 'seed' ? await seed() : await run();
  const json = `${JSON.stringify(result, null, 2)}\n`;
  if (OUT_JSON) {
    await mkdir(dirname(OUT_JSON), { recursive: true });
    await writeFile(OUT_JSON, json);
    log(`report written to ${OUT_JSON}`);
  }
  process.stdout.write(json);

  if (FAIL_ON_MISS) {
    const misses = (result as RunReport).verdicts.filter((verdict) => verdict.pass === false);
    if (misses.length > 0) {
      for (const miss of misses) log(`MISS: ${miss.target} -> ${miss.measured}`);
      process.exitCode = 1;
    }
  }
}
