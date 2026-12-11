import { spawn, spawnSync, type ChildProcess } from 'node:child_process';
import { existsSync, mkdirSync, openSync, readFileSync, writeFileSync, truncateSync } from 'node:fs';
import { stat } from 'node:fs/promises';
import { createConnection } from 'node:net';
import { basename, resolve } from 'node:path';
import postgres from 'postgres';
import {
  ADMIN_EMAIL,
  ADMIN_PASSWORD,
  API_BASE_URL,
  BASE_URL,
  DATABASE_URL,
  JWT_SECRET,
  LOG_DIR,
  MEDIA_DIR,
  PORT,
  REPO_ROOT,
  STACK_FILE,
  WORK_DIR,
} from './env';

/**
 * The suite owns its stack (docs/qa/TESTING.md §7.3):
 *
 *   Postgres container : berrydisco-test-db on 127.0.0.1:55432, database `berrydisco_e2e`
 *   migrations         : `pnpm db:migrate` (packages/db/migrate-cli.ts), the operator path
 *   admin              : seeded by the API boot (`apps/api/src/server.ts` -> ensureAdminUser)
 *   api + worker       : the real processes on PORT, DATA_DIR pointing at a temp directory
 *
 * No test helper re-implements the server bootstrap; it starts the same entrypoints the
 * deployment runs and talks to them over HTTP.
 */

export interface StackState {
  baseUrl: string;
  apiBaseUrl: string;
  port: number;
  databaseUrl: string;
  dataDir: string;
  env: Record<string, string>;
  apiPid: number | null;
  workerPid: number | null;
  seeded: {
    trackId: string;
    trackTitle: string;
    albumTitle: string;
    albumId: string;
    artistId: string;
    artistName: string;
  } | null;
}

export interface PollOptions {
  timeoutMs?: number;
  intervalMs?: number;
  message?: string;
}

export class FatalProbeError extends Error {}

export async function pollUntil<T>(
  probe: () => Promise<T | null> | T | null,
  options: PollOptions = {},
): Promise<T> {
  const timeoutMs = options.timeoutMs ?? 30_000;
  const intervalMs = options.intervalMs ?? 250;
  const deadline = Date.now() + timeoutMs;
  let last: unknown = null;
  while (Date.now() < deadline) {
    try {
      const value = await probe();
      if (value !== null && value !== undefined) return value;
    } catch (error) {
      if (error instanceof FatalProbeError) throw error;
      last = error;
    }
    await new Promise((done) => setTimeout(done, intervalMs));
  }
  throw new Error(
    `${options.message ?? 'condition not met'} after ${timeoutMs} ms${last ? `: ${String(last)}` : ''}`,
  );
}

export function stackEnv(state: Pick<StackState, 'dataDir' | 'databaseUrl'>): Record<string, string> {
  return {
    NODE_ENV: 'test',
    PORT: String(PORT),
    HOST: '127.0.0.1',
    LOG_LEVEL: process.env.E2E_LOG_LEVEL ?? 'info',
    PUBLIC_BASE_URL: BASE_URL,
    SERVER_NAME: 'BerryDisco E2E',
    DATABASE_URL: state.databaseUrl,
    DATABASE_POOL_MAX: '5',
    JWT_SECRET,
    ACCESS_TOKEN_TTL_SECONDS: '900',
    REFRESH_TOKEN_TTL_SECONDS: '2592000',
    ADMIN_EMAIL,
    ADMIN_PASSWORD,
    ALLOW_SIGNUP: 'false',
    BERRYDISCO_CLI_DISABLED: '0',
    DATA_DIR: state.dataDir,
    MAX_UPLOAD_MB: '64',
    MAX_TRACK_DURATION_SEC: '14400',
    WORKER_CONCURRENCY: '2',
    JOB_RETENTION_HOURS: '72',
    METRICS_ENABLED: 'false',
    CORS_ORIGINS: '',
    LIBRARY_SCAN_ROOTS: '',
    TZ: 'UTC',
  };
}

// --- database ---------------------------------------------------------------

function quoteIdent(name: string): string {
  if (!/^[A-Za-z_][A-Za-z0-9_]*$/.test(name)) throw new Error(`unsafe identifier: ${name}`);
  return `"${name}"`;
}

/**
 * Drops and recreates the dedicated database so a previous run cannot leak rows into
 * this one. Only ever touches the database named in DATABASE_URL.
 */
export async function resetDatabase(url = DATABASE_URL): Promise<void> {
  const name = new URL(url).pathname.replace(/^\//, '');
  if (!name.endsWith('_e2e')) {
    throw new Error(`refusing to reset ${name}: the E2E suite only owns databases named *_e2e`);
  }
  const adminUrl = url.replace(/\/[^/]+$/, '/postgres');
  const admin = postgres(adminUrl, { max: 1, onnotice: () => undefined });
  try {
    await admin.unsafe(`DROP DATABASE IF EXISTS ${quoteIdent(name)} WITH (FORCE)`);
    await admin.unsafe(`CREATE DATABASE ${quoteIdent(name)}`);
  } finally {
    await admin.end({ timeout: 5 });
  }
}

export async function migrateDatabase(env: Record<string, string>): Promise<void> {
  const result = spawnSync(pnpmBin(), ['--silent', 'db:migrate'], {
    cwd: REPO_ROOT,
    env: { ...process.env, ...env },
    encoding: 'utf8',
    timeout: 180_000,
  });
  if (result.status !== 0) {
    throw new Error(
      `pnpm db:migrate failed (${String(result.status)})\n${result.stdout ?? ''}\n${result.stderr ?? ''}`,
    );
  }
}

export async function queryDatabase<T extends Record<string, unknown>>(
  state: StackState,
  sql: string,
  parameters: unknown[] = [],
): Promise<T[]> {
  const client = postgres(state.databaseUrl, { max: 1, onnotice: () => undefined });
  try {
    const result = await client.unsafe(sql, parameters as never[]);
    return result as unknown as T[];
  } finally {
    await client.end({ timeout: 5 });
  }
}

// --- processes --------------------------------------------------------------

function pnpmBin(): string {
  return process.env.E2E_PNPM_BIN ?? 'pnpm';
}

function openLog(name: string, truncate: boolean): number {
  mkdirSync(LOG_DIR, { recursive: true });
  const path = resolve(LOG_DIR, name);
  if (truncate) writeFileSync(path, '');
  else if (existsSync(path)) truncateSync(path, 0);
  return openSync(path, 'a');
}

function startDetached(
  args: string[],
  env: Record<string, string>,
  logName: string,
): ChildProcess {
  const fd = openLog(logName, true);
  const child = spawn(pnpmBin(), ['--silent', ...args], {
    cwd: REPO_ROOT,
    env: { ...process.env, ...env, FORCE_COLOR: '0', NO_COLOR: '1' },
    detached: true,
    stdio: ['ignore', fd, fd],
  });
  child.unref();
  if (!child.pid) throw new Error(`failed to spawn pnpm ${args.join(' ')}`);
  return child;
}

function isAlive(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
}

async function stopPid(pid: number | null): Promise<void> {
  if (!pid || !isAlive(pid)) return;
  try {
    process.kill(-pid, 'SIGTERM');
  } catch {
    process.kill(pid, 'SIGTERM');
  }
  const deadline = Date.now() + 15_000;
  while (Date.now() < deadline) {
    if (!isAlive(pid)) return;
    await new Promise((done) => setTimeout(done, 100));
  }
  try {
    process.kill(-pid, 'SIGKILL');
  } catch {
    process.kill(pid, 'SIGKILL');
  }
}

export function startApi(state: StackState): StackState {
  if (state.apiPid && isAlive(state.apiPid)) return state;
  const child = startDetached(['start:api'], state.env, 'api.log');
  return { ...state, apiPid: child.pid ?? null };
}

export function startWorker(state: StackState): StackState {
  if (state.workerPid && isAlive(state.workerPid)) return state;
  const child = startDetached(['start:worker'], state.env, 'worker.log');
  return { ...state, workerPid: child.pid ?? null };
}

export async function stopApi(state: StackState): Promise<StackState> {
  await stopPid(state.apiPid);
  await waitForApiDown(state);
  return { ...state, apiPid: null };
}

export async function restartApi(state: StackState): Promise<StackState> {
  const stopped = await stopApi(state);
  const started = startApi(stopped);
  await waitForHealth(started);
  return started;
}

export async function stopStack(state: StackState): Promise<void> {
  await stopPid(state.apiPid);
  await stopPid(state.workerPid);
}

export async function readLog(name: string): Promise<string> {
  const path = resolve(LOG_DIR, name);
  if (!existsSync(path)) return '';
  return readFileSync(path, 'utf8');
}

// --- HTTP -------------------------------------------------------------------

export interface ApiResult<T> {
  status: number;
  body: T;
}

export async function apiRequest<T>(
  state: StackState,
  path: string,
  init: RequestInit & { token?: string } = {},
): Promise<ApiResult<T>> {
  const { token, headers, ...rest } = init;
  const response = await fetch(`${state.apiBaseUrl}${path}`, {
    ...rest,
    headers: {
      ...(headers ?? {}),
      ...(token ? { authorization: `Bearer ${token}` } : {}),
    },
  });
  const text = await response.text();
  const body = text ? (JSON.parse(text) as T) : (undefined as T);
  return { status: response.status, body };
}

/**
 * Fails fast when something already listens on the suite's port. Without this the health
 * probe would happily talk to a foreign server and the scenarios would fail mysteriously.
 */
export async function assertPortFree(port = PORT): Promise<void> {
  const busy = await new Promise<boolean>((done) => {
    const socket = createConnection({ host: '127.0.0.1', port });
    const finish = (value: boolean): void => {
      socket.destroy();
      done(value);
    };
    socket.setTimeout(500);
    socket.once('connect', () => finish(true));
    socket.once('timeout', () => finish(false));
    socket.once('error', () => finish(false));
  });
  if (busy) {
    throw new Error(
      `127.0.0.1:${port} is already in use. The desktop E2E suite owns that port; stop the other process or set E2E_PORT.`,
    );
  }
}

export async function waitForHealth(state: StackState, timeoutMs = 90_000): Promise<void> {
  const pid = state.apiPid;
  await pollUntil(
    async () => {
      if (pid !== null && !isAlive(pid)) {
        throw new FatalProbeError(
          `the API process exited before answering /health:\n${(await readLog('api.log')).slice(-3_000)}`,
        );
      }
      try {
        const response = await fetch(`${state.apiBaseUrl}/health`);
        return response.ok ? true : null;
      } catch {
        return null;
      }
    },
    { timeoutMs, intervalMs: 200, message: `${state.apiBaseUrl}/health did not become ready` },
  );
}

export async function waitForApiDown(state: StackState, timeoutMs = 20_000): Promise<void> {
  await pollUntil(
    async () => {
      try {
        await fetch(`${state.apiBaseUrl}/health`);
        return null;
      } catch {
        return true;
      }
    },
    { timeoutMs, intervalMs: 100, message: 'the API did not stop' },
  );
}

export interface AuthTokens {
  accessToken: string;
  refreshToken: string;
  user: { id: string; email: string };
}

export async function login(state: StackState): Promise<AuthTokens> {
  const result = await apiRequest<AuthTokens>(state, '/auth/login', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({
      email: ADMIN_EMAIL,
      password: ADMIN_PASSWORD,
      deviceName: 'e2e',
      platform: 'desktop',
    }),
  });
  if (result.status !== 200) {
    throw new Error(`seeded admin cannot log in (${result.status}): ${JSON.stringify(result.body)}`);
  }
  return result.body;
}

export interface ImportJob {
  importId: string;
  status: 'queued' | 'running' | 'succeeded' | 'partial' | 'failed';
  trackId: string | null;
}

export async function importFile(
  state: StackState,
  token: string,
  path: string,
): Promise<ImportJob> {
  const bytes = await import('node:fs/promises').then((fs) => fs.readFile(path));
  const form = new FormData();
  form.set('file', new Blob([new Uint8Array(bytes)]), basename(path));
  const response = await fetch(`${state.apiBaseUrl}/imports`, {
    method: 'POST',
    headers: { authorization: `Bearer ${token}` },
    body: form,
  });
  const body = (await response.json()) as ImportJob;
  if (response.status !== 202) {
    throw new Error(`POST /imports rejected ${path} (${response.status}): ${JSON.stringify(body)}`);
  }
  return body;
}

/**
 * Polls `GET /imports/{id}` until the job reaches a terminal state. `partial` is terminal too:
 * the contract says so (`docs/api/openapi.yaml`, `ImportStatus`) and means the audio was imported
 * with warnings, so treating it as unsettled hangs for the whole timeout on every fixture whose
 * tags are incomplete or whose artwork was dropped.
 */
export async function waitForImport(
  state: StackState,
  token: string,
  importId: string,
  timeoutMs = 120_000,
): Promise<ImportJob> {
  return pollUntil(
    async () => {
      const result = await apiRequest<ImportJob>(state, `/imports/${importId}`, { token });
      if (result.status !== 200) return null;
      const { status } = result.body;
      if (status === 'succeeded' || status === 'partial' || status === 'failed') return result.body;
      return null;
    },
    { timeoutMs, intervalMs: 250, message: `import ${importId} did not finish` },
  );
}

/**
 * Enqueues a library rescan through the operator CLI (`pnpm cli rescan`, `apps/api/src/cli.ts`),
 * which is the same entrypoint `docs/ops/RUNBOOK.md` tells an operator to use. The suite's own
 * worker owns the job, so this only proves the enqueue; a caller that needs the effect polls the
 * index for it (`scanLibrary` imports what it finds and deletes rows whose file is gone).
 */
export async function rescanLibrary(state: StackState, path = '.'): Promise<void> {
  const result = spawnSync(pnpmBin(), ['--silent', 'cli', 'rescan', '--path', path], {
    cwd: REPO_ROOT,
    env: { ...process.env, ...state.env, FORCE_COLOR: '0', NO_COLOR: '1' },
    encoding: 'utf8',
    timeout: 120_000,
  });
  if (result.status !== 0) {
    throw new Error(
      `pnpm cli rescan failed (${String(result.status)})\n${result.stdout ?? ''}\n${result.stderr ?? ''}`,
    );
  }
}

// --- fixtures ---------------------------------------------------------------

const FFMPEG_CANDIDATES = [
  process.env.FFMPEG_PATH,
  '/home/togu/.local/bin/ffmpeg',
  'ffmpeg',
].filter((value): value is string => Boolean(value));

function findFfmpeg(): string {
  for (const candidate of FFMPEG_CANDIDATES) {
    const probe = spawnSync(candidate, ['-version'], { encoding: 'utf8' });
    if (probe.status === 0) return candidate;
  }
  throw new Error(
    'ffmpeg not found. Set FFMPEG_PATH; the suite generates a 30 s track so the seek scenario has room to move.',
  );
}

/**
 * The committed fixtures are one to two seconds long, which leaves no room to seek to 70%
 * and keep playing. A 30 s tone is generated into the gitignored `.e2e/` directory instead
 * of committing a larger binary (AGENTS.md §8).
 */
export async function longFixture(): Promise<string> {
  mkdirSync(MEDIA_DIR, { recursive: true });
  const target = resolve(MEDIA_DIR, 'e2e-long-track.flac');
  if (existsSync(target) && (await stat(target)).size > 10_000) return target;
  const ffmpeg = findFfmpeg();
  const result = spawnSync(
    ffmpeg,
    [
      '-hide_banner',
      '-loglevel',
      'error',
      '-y',
      '-f',
      'lavfi',
      '-i',
      'sine=frequency=440:sample_rate=44100:duration=30',
      '-ac',
      '2',
      '-c:a',
      'flac',
      '-metadata',
      'title=E2E Long Track',
      '-metadata',
      'artist=E2E Artist',
      '-metadata',
      'album_artist=E2E Artist',
      '-metadata',
      'album=E2E Album',
      '-metadata',
      'date=2024',
      '-metadata',
      'genre=Ambient',
      '-metadata',
      'track=1',
      target,
    ],
    { encoding: 'utf8' },
  );
  if (result.status !== 0) {
    throw new Error(`ffmpeg failed to generate the long fixture: ${result.stderr ?? ''}`);
  }
  return target;
}

export async function seedLibrary(
  state: StackState,
): Promise<StackState> {
  const token = (await login(state)).accessToken;
  const job = await importFile(state, token, await longFixture());
  const finished = await waitForImport(state, token, job.importId);
  if (finished.status !== 'succeeded') {
    throw new Error(`seeding import did not succeed: ${JSON.stringify(finished)}`);
  }
  const tracks = await apiRequest<{
    items: { id: string; title: string; albumId: string; albumTitle: string; albumArtistId: string; albumArtistName: string }[];
  }>(
    state,
    '/tracks?limit=10&sort=title',
    { token },
  );
  const track = tracks.body.items[0];
  if (!track) throw new Error('the seeded import produced no track');
  return {
    ...state,
    seeded: {
      trackId: track.id,
      trackTitle: track.title,
      albumTitle: track.albumTitle,
      albumId: track.albumId,
      artistId: track.albumArtistId,
      artistName: track.albumArtistName,
    },
  };
}

// --- state file -------------------------------------------------------------

export function newStackState(env: Record<string, string>, dataDir: string): StackState {
  return {
    baseUrl: BASE_URL,
    apiBaseUrl: API_BASE_URL,
    port: PORT,
    databaseUrl: env.DATABASE_URL ?? DATABASE_URL,
    dataDir,
    env,
    apiPid: null,
    workerPid: null,
    seeded: null,
  };
}

export function writeStack(state: StackState): void {
  mkdirSync(WORK_DIR, { recursive: true });
  writeFileSync(STACK_FILE, `${JSON.stringify(state, null, 2)}\n`);
}

export function readStack(): StackState {
  if (!existsSync(STACK_FILE)) {
    throw new Error(
      `${STACK_FILE} is missing: global setup did not run. Start the suite with \`pnpm test:e2e:desktop\`.`,
    );
  }
  return JSON.parse(readFileSync(STACK_FILE, 'utf8')) as StackState;
}
