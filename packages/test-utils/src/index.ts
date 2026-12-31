import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { DEFAULT_ANALYSIS_WINDOW_SECONDS, DEFAULT_ENRICHMENT_CONTACT, type AppConfig } from '@berrydisco/config';
import { createSql, migrate, type Sql } from '@berrydisco/db';
import { ensureAdminUser } from '@berrydisco/auth';

export const TEST_DATABASE_URL =
  process.env.TEST_DATABASE_URL ??
  process.env.DATABASE_URL ??
  'postgres://berrydisco:test@localhost:55432/berrydisco_test';

export const MIGRATIONS_DIR = resolve(
  new URL('../../../packages/db/migrations', import.meta.url).pathname,
);

export const TEST_ADMIN_EMAIL = 'owner@example.com';
export const TEST_ADMIN_PASSWORD = 'correct-horse-battery-staple';

export interface TestConfigResult {
  config: AppConfig;
  dataDir: string;
  cleanup: () => Promise<void>;
}

export async function makeTestConfig(overrides: Partial<AppConfig> = {}): Promise<TestConfigResult> {
  const dataDir = await mkdtemp(join(tmpdir(), 'berrydisco-test-'));
  const config: AppConfig = {
    NODE_ENV: 'test',
    PORT: 0,
    HOST: '127.0.0.1',
    LOG_LEVEL: 'silent',
    TRUST_PROXY: false,
    PUBLIC_BASE_URL: undefined,
    SERVER_NAME: 'BerryDisco Test',
    DATABASE_URL: TEST_DATABASE_URL,
    DATABASE_POOL_MAX: 5,
    JWT_SECRET: 'test-secret-0123456789-abcdefghijklmnopqrstuvwxyz',
    ACCESS_TOKEN_TTL_SECONDS: 900,
    REFRESH_TOKEN_TTL_SECONDS: 2_592_000,
    ADMIN_EMAIL: TEST_ADMIN_EMAIL,
    ADMIN_PASSWORD: TEST_ADMIN_PASSWORD,
    ALLOW_SIGNUP: false,
    BERRYDISCO_CLI_DISABLED: false,
    DATA_DIR: dataDir,
    MAX_UPLOAD_MB: 8,
    MAX_TRACK_DURATION_SEC: 14_400,
    TRANSCODE_ENABLED: false,
    TRANSCODE_CACHE_MAX_MB: 4096,
    MEDIA_THREADS: 1,
    FFMPEG_PATH: '',
    ANALYSIS_WINDOW_SECONDS: DEFAULT_ANALYSIS_WINDOW_SECONDS,
    WORKER_CONCURRENCY: 2,
    JOB_RETENTION_HOURS: 72,
    MIGRATIONS_DIR,
    METRICS_ENABLED: false,
    METRICS_TOKEN: undefined,
    CRASH_REPORTING_URL: undefined,
    ENABLE_ENRICHMENT: true,
    ENABLE_LYRICS: true,
    ENRICHMENT_CONTACT: DEFAULT_ENRICHMENT_CONTACT,
    dataDir,
    allowedCodecs: ['flac', 'mp3', 'm4a', 'aac', 'ogg', 'opus', 'wav', 'aiff'],
    corsOrigins: [],
    libraryScanRoots: [],
    maxUploadBytes: 8 * 1024 * 1024,
    maxTrackDurationSec: 14_400,
    ffmpegPath: 'ffmpeg',
    analysisWindowSeconds: DEFAULT_ANALYSIS_WINDOW_SECONDS,
    transcodeCacheMaxBytes: 4096 * 1024 * 1024,
    isProduction: false,
    enableEnrichment: true,
    enableLyrics: true,
    enrichmentContact: DEFAULT_ENRICHMENT_CONTACT,
    soulseekEnabled: false,
    soulseekDownloadsDir: join(dataDir, 'soulseek', 'downloads'),
    ...overrides,
  };
  // Mirror `effectiveAllowedCodecs()` in packages/config: a test that turns the cache on also
  // accepts the three containers it exists for. Kept inline so this helper needs no value import
  // from the config package (its only dependency there is the AppConfig type).
  if (config.TRANSCODE_ENABLED) {
    config.allowedCodecs = [...new Set([...config.allowedCodecs, 'wma', 'ape', 'dsf'])];
  }
  return {
    config,
    dataDir,
    cleanup: async () => {
      await rm(dataDir, { recursive: true, force: true });
    },
  };
}

export async function openTestDatabase(url = TEST_DATABASE_URL): Promise<Sql> {
  const sql = createSql(url, { max: 5, applicationName: 'berrydisco-tests' });
  await migrate(sql, MIGRATIONS_DIR);
  return sql;
}

const MUTABLE_TABLES = [
  'soulseek_downloads',
  'metadata_enrichment_attempts',
  'metadata_enrichments',
  'playlist_items',
  'playlists',
  'play_events',
  'import_jobs',
  'upload_chunks',
  'uploads',
  'idempotency_keys',
  'login_failures',
  'refresh_tokens',
  'track_artists',
  'tracks',
  'albums',
  'artists',
  'users',
];

export async function resetDatabase(sql: Sql): Promise<void> {
  await sql.unsafe(`TRUNCATE ${MUTABLE_TABLES.join(', ')} CASCADE`);
}

export async function seedAdmin(sql: Sql, config: AppConfig): Promise<void> {
  await ensureAdminUser(sql, config);
}

export function fixture(name: string): string {
  return resolve(new URL(`../../../test/fixtures/${name}`, import.meta.url).pathname);
}
