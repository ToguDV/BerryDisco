import { resolve } from 'node:path';
import { z } from 'zod';

const bool = z
  .enum(['true', 'false', '1', '0'])
  .transform((value) => value === 'true' || value === '1');

const emptyToUndefined = (value: unknown): unknown =>
  typeof value === 'string' && value.trim() === '' ? undefined : value;

/**
 * Decode cap in seconds for analysis (ADR-0012 amendment): the worker decodes at most this
 * many seconds, and the analysis window cannot exceed it — a window above the cap would
 * silently degrade to whole-decode instead of being rejected. Single source: the env schema
 * below bounds `ANALYSIS_WINDOW_SECONDS` by it, and `apps/worker/src/features/decode.ts`
 * imports it (re-exported there as `ANALYSIS_MAX_SECONDS` for existing callers).
 */
export const ANALYSIS_MAX_SECONDS = 300;

/**
 * Default analysis window in seconds (ADR-0012 amendment): the single source of the default.
 * Consumed by the env schema below, `makeTestConfig`, and the analysis bench; the literal in
 * `.env.example` is the operator-facing copy of this value.
 */
export const DEFAULT_ANALYSIS_WINDOW_SECONDS = 20;

/** Minimum analysis window in seconds; below this the rhythm/key estimators have too little signal. */
export const ANALYSIS_WINDOW_MIN_SECONDS = 10;

/**
 * Default contact in the MusicBrainz User-Agent when `ENRICHMENT_CONTACT` is empty (ADR-0026).
 * MusicBrainz requires a real contact; this is the project's public repository URL and any
 * deployment can override it with its own address. Consumed by the env schema below and
 * `packages/test-utils`; the literal in `.env.example` documents the default.
 */
export const DEFAULT_ENRICHMENT_CONTACT = 'https://github.com/ToguDV/BerryDisco';

const envSchema = z.object({
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
  PORT: z.coerce.number().int().min(1).max(65535).default(8080),
  HOST: z.string().default('0.0.0.0'),
  LOG_LEVEL: z.enum(['fatal', 'error', 'warn', 'info', 'debug', 'trace', 'silent']).default('info'),
  TRUST_PROXY: bool.prefault('false'),
  PUBLIC_BASE_URL: z.string().url().optional(),
  CORS_ORIGINS: z.string().default(''),
  SERVER_NAME: z.string().min(1).max(100).default('BerryDisco'),

  DATABASE_URL: z.string().min(1),
  DATABASE_POOL_MAX: z.coerce.number().int().min(1).max(100).default(10),

  JWT_SECRET: z.string().min(32),
  ACCESS_TOKEN_TTL_SECONDS: z.coerce.number().int().min(60).max(3600).default(900),
  REFRESH_TOKEN_TTL_SECONDS: z.coerce.number().int().min(3600).default(2_592_000),
  ADMIN_EMAIL: z.string().email(),
  ADMIN_PASSWORD: z.string().default(''),
  ALLOW_SIGNUP: bool.prefault('false'),
  BERRYDISCO_CLI_DISABLED: bool.prefault('false'),

  DATA_DIR: z.string().default('./data'),
  MAX_UPLOAD_MB: z.coerce.number().int().min(1).max(2048).default(2048),
  MAX_TRACK_DURATION_SEC: z.coerce.number().int().min(1).max(86_400).default(14_400),
  ALLOWED_CODECS: z.string().default('flac,mp3,m4a,aac,ogg,opus,wav,aiff'),
  LIBRARY_SCAN_ROOTS: z.string().default(''),

  // Transcode cache (ADR-0021). Off by default: `false` is the v1 server, which rejects
  // ALAC/APE/WMA/DSD at import with `unsupported_codec` (AC-21).
  TRANSCODE_ENABLED: bool.prefault('false'),
  TRANSCODE_CACHE_MAX_MB: z.coerce.number().int().min(64).max(1_048_576).default(4096),
  MEDIA_THREADS: z.coerce.number().int().min(1).max(16).default(1),
  FFMPEG_PATH: z.string().default(''),
  // Audio-analysis window (ADR-0012 amendment, 2026-12-10): features and the embedding
  // describe the loudest this many seconds of the decoded signal, not the whole file.
  // 300 reproduces the pre-window whole-decode behaviour; the 20 s default is the longest
  // window that met ROADMAP M4 exit criterion 1 (≥95 % of the 2 000-track reference library in
  // 24 h = 1.32 tracks/min; the 20 000-track stress figure needs 13.19 tracks/min)
  // under the 1 CPU cap on the reference fixture (TESTING.md §6.1). Minimum 10 s: below that the rhythm/key
  // estimators have too little signal to summarise.
  ANALYSIS_WINDOW_SECONDS: z.coerce
    .number()
    .int()
    .min(ANALYSIS_WINDOW_MIN_SECONDS)
    .max(ANALYSIS_MAX_SECONDS)
    .default(DEFAULT_ANALYSIS_WINDOW_SECONDS),

  WORKER_CONCURRENCY: z.coerce.number().int().min(1).max(16).default(2),
  JOB_RETENTION_HOURS: z.coerce.number().int().min(1).default(72),

  MIGRATIONS_DIR: z.string().optional(),
  METRICS_ENABLED: bool.prefault('false'),
  // Empty in `.env.example` and optional in development; required (and ≥ 32
  // bytes) the moment METRICS_ENABLED is true. SECURITY.md §10.
  METRICS_TOKEN: z.preprocess(
    (value) => (value === '' ? undefined : value),
    z.string().min(32).optional(),
  ),
  CRASH_REPORTING_URL: z.string().optional(),

  // External metadata enrichment (ADR-0024), enabled by default (ADR-0026): the server
  // advertises `enrichment.musicbrainz` and the three enrich routes answer. With
  // ENABLE_ENRICHMENT=false the capability is absent and the routes answer 404 not_found.
  // ENRICHMENT_CONTACT is the contact in the MusicBrainz User-Agent (`SECURITY.md` §6.6);
  // empty or blank falls back to DEFAULT_ENRICHMENT_CONTACT. The contact must be a single
  // line of printable ASCII (no CR/LF or control characters) so every outbound header is
  // valid.
  ENABLE_ENRICHMENT: bool.prefault('true'),
  // Song lyrics (ADR-0032), enabled by default: the server advertises the `lyrics` capability
  // and serves GET /tracks/{id}/lyrics plus POST /tracks/{id}/lyrics/refresh, fetching on demand
  // from LRCLIB (primary) and lyrics.ovh (fallback) through the guarded outbound client
  // (SECURITY §6.6). ENABLE_LYRICS=false omits the capability and both routes answer 404
  // not_found without spending quota. Independent of ENABLE_ENRICHMENT.
  ENABLE_LYRICS: bool.prefault('true'),
  ENRICHMENT_CONTACT: z.preprocess(
    (value) => (typeof value === 'string' && value.trim() === '' ? undefined : value),
    z
      .string()
      .refine((value) => /^[\x20-\x7e]*$/.test(value), {
        message:
          'ENRICHMENT_CONTACT must be a single line of printable ASCII characters (no CR, LF or control characters)',
      })
      .transform((value) => value.trim())
      .refine((value) => value.length <= 200, {
        message: 'ENRICHMENT_CONTACT must be at most 200 characters',
      })
      .default(DEFAULT_ENRICHMENT_CONTACT),
  ),

  // Soulseek acquisition through an operator-run slskd companion (ADR-0031). Off by default:
  // the server advertises the `soulseek` capability and registers its routes/queue only when
  // SOULSEEK_ENABLED=true. Never holds Soulseek credentials: those belong to slskd; this is
  // slskd's base URL and optional API key. SOULSEEK_DOWNLOADS_DIR is the path the worker reads
  // completed transfers from (default: ${DATA_DIR}/soulseek/downloads).
  SOULSEEK_ENABLED: bool.prefault('false'),
  SOULSEEK_BASE_URL: z.preprocess(emptyToUndefined, z.string().optional()),
  SOULSEEK_API_KEY: z.preprocess(emptyToUndefined, z.string().min(16).max(255).optional()),
  SOULSEEK_DOWNLOADS_DIR: z.preprocess(emptyToUndefined, z.string().min(1).optional()),
});

export type RawEnv = z.infer<typeof envSchema>;

export interface AppConfig
  extends Omit<
    RawEnv,
    | 'ALLOWED_CODECS'
    | 'CORS_ORIGINS'
    | 'LIBRARY_SCAN_ROOTS'
    | 'SOULSEEK_ENABLED'
    | 'SOULSEEK_BASE_URL'
    | 'SOULSEEK_API_KEY'
    | 'SOULSEEK_DOWNLOADS_DIR'
  > {
  dataDir: string;
  allowedCodecs: string[];
  corsOrigins: string[];
  libraryScanRoots: string[];
  maxUploadBytes: number;
  maxTrackDurationSec: number;
  /** Binary the worker spawns for ffmpeg work (`media.derivative`, M4 decoding); `ffmpeg` when `FFMPEG_PATH` is empty. */
  ffmpegPath: string;
  /** Loudest-window length in seconds the analyser summarises per track (`ANALYSIS_WINDOW_SECONDS`). */
  analysisWindowSeconds: number;
  transcodeCacheMaxBytes: number;
  isProduction: boolean;
  /** Whether MusicBrainz enrichment is advertised and its routes answer (ADR-0024, enabled by default per ADR-0026). */
  enableEnrichment: boolean;
  /** Whether song lyrics are advertised and fetched (ADR-0032, enabled by default). */
  enableLyrics: boolean;
  /** Contact string embedded in the MusicBrainz User-Agent; defaults to `DEFAULT_ENRICHMENT_CONTACT`. */
  enrichmentContact: string;
  /** Whether the opt-in Soulseek acquisition surface (ADR-0031) is enabled. */
  soulseekEnabled: boolean;
  /** Base URL of the operator-run slskd companion; required when `soulseekEnabled` is true. */
  soulseekBaseUrl?: string;
  /** Optional slskd API key (`X-API-Key`); never logged. */
  soulseekApiKey?: string;
  /** Directory the worker reads slskd's completed downloads from (`SOULSEEK_DOWNLOADS_DIR`). */
  soulseekDownloadsDir: string;
}

/**
 * Containers the transcode cache is the only way to play (ADR-0021). ALAC is not here: it rides
 * inside `.m4a`, which the allow-list already names, and is rejected by codec after parsing.
 */
export const TRANSCODE_EXTENSIONS = ['wma', 'ape', 'dsf'] as const;

/**
 * What the server actually accepts. With the cache enabled the three containers join the base
 * list, so `POST /uploads` accepts them and `/server/info` advertises the truth instead of a
 * list the import would contradict.
 */
export function effectiveAllowedCodecs(
  base: readonly string[],
  transcodeEnabled: boolean,
): string[] {
  if (!transcodeEnabled) return [...base];
  return [...new Set([...base, ...TRANSCODE_EXTENSIONS])];
}

const PLACEHOLDERS = ['CHANGE_ME', 'change-me', 'example', 'your-secret'];

function assertNotPlaceholder(value: string, name: string): void {
  for (const marker of PLACEHOLDERS) {
    if (value.toLowerCase().includes(marker.toLowerCase())) {
      throw new Error(
        `${name} still contains a placeholder value (${marker}). Generate a real secret before booting.`,
      );
    }
  }
}

export function loadConfig(env: NodeJS.ProcessEnv = process.env): AppConfig {
  const parsed = envSchema.safeParse(env);
  if (!parsed.success) {
    const lines = parsed.error.issues.map(
      (issue) => `  - ${issue.path.join('.')}: ${issue.message}`,
    );
    throw new Error(`Invalid environment configuration:\n${lines.join('\n')}`);
  }
  const raw = parsed.data;

  assertNotPlaceholder(raw.JWT_SECRET, 'JWT_SECRET');
  if (raw.JWT_SECRET.length < 32) throw new Error('JWT_SECRET must be at least 32 bytes');
  assertNotPlaceholder(raw.DATABASE_URL, 'DATABASE_URL');
  if (raw.ADMIN_PASSWORD && raw.ADMIN_PASSWORD.toLowerCase().includes('change_me')) {
    throw new Error('ADMIN_PASSWORD still contains the example placeholder');
  }
  if (raw.ALLOW_SIGNUP) throw new Error('ALLOW_SIGNUP must stay false in BerryDisco v1');
  if (raw.METRICS_ENABLED && !raw.METRICS_TOKEN) {
    throw new Error(
      'METRICS_ENABLED=true requires METRICS_TOKEN (>= 32 bytes): /metrics is never anonymous (SECURITY.md §10)',
    );
  }
  if (raw.METRICS_TOKEN) assertNotPlaceholder(raw.METRICS_TOKEN, 'METRICS_TOKEN');
  if (raw.ENABLE_ENRICHMENT) {
    if (!raw.ENRICHMENT_CONTACT) {
      throw new Error(
        'ENRICHMENT_CONTACT must resolve to a contact address for the MusicBrainz User-Agent (SECURITY.md §6.6)',
      );
    }
    assertNotPlaceholder(raw.ENRICHMENT_CONTACT, 'ENRICHMENT_CONTACT');
  }
  if (!/^postgres(ql)?:\/\//.test(raw.DATABASE_URL)) {
    throw new Error('DATABASE_URL must be a postgres:// connection string');
  }

  let soulseekBaseUrl: string | undefined;
  if (raw.SOULSEEK_ENABLED) {
    if (!raw.SOULSEEK_BASE_URL) {
      throw new Error(
        'SOULSEEK_ENABLED=true requires SOULSEEK_BASE_URL (for example http://slskd:5030, ADR-0031)',
      );
    }
    let parsedUrl: URL;
    try {
      parsedUrl = new URL(raw.SOULSEEK_BASE_URL);
    } catch {
      throw new Error('SOULSEEK_BASE_URL must be a valid http:// or https:// URL');
    }
    if (parsedUrl.protocol !== 'http:' && parsedUrl.protocol !== 'https:') {
      throw new Error('SOULSEEK_BASE_URL must be a valid http:// or https:// URL');
    }
    if (parsedUrl.username || parsedUrl.password) {
      throw new Error('SOULSEEK_BASE_URL must not contain credentials; use SOULSEEK_API_KEY');
    }
    soulseekBaseUrl = raw.SOULSEEK_BASE_URL.replace(/\/+$/, '');
    if (!raw.SOULSEEK_API_KEY) {
      throw new Error(
        'SOULSEEK_ENABLED=true requires SOULSEEK_API_KEY (16-255 characters, shared with slskd)',
      );
    }
    assertNotPlaceholder(raw.SOULSEEK_API_KEY, 'SOULSEEK_API_KEY');
  }
  const dataDir = resolve(raw.DATA_DIR);

  const allowedCodecs = raw.ALLOWED_CODECS.split(',')
    .map((value) => value.trim().toLowerCase())
    .filter(Boolean);
  if (allowedCodecs.length === 0) throw new Error('ALLOWED_CODECS must not be empty');

  return {
    ...raw,
    dataDir,
    allowedCodecs: effectiveAllowedCodecs(allowedCodecs, raw.TRANSCODE_ENABLED),
    corsOrigins: raw.CORS_ORIGINS.split(',')
      .map((value) => value.trim())
      .filter(Boolean),
    libraryScanRoots: raw.LIBRARY_SCAN_ROOTS.split(',')
      .map((value) => value.trim())
      .filter(Boolean),
    maxUploadBytes: raw.MAX_UPLOAD_MB * 1024 * 1024,
    maxTrackDurationSec: raw.MAX_TRACK_DURATION_SEC,
    ffmpegPath: raw.FFMPEG_PATH.trim() || 'ffmpeg',
    analysisWindowSeconds: raw.ANALYSIS_WINDOW_SECONDS,
    transcodeCacheMaxBytes: raw.TRANSCODE_CACHE_MAX_MB * 1024 * 1024,
    isProduction: raw.NODE_ENV === 'production',
    enableEnrichment: raw.ENABLE_ENRICHMENT,
    enrichmentContact: raw.ENRICHMENT_CONTACT,
    enableLyrics: raw.ENABLE_LYRICS,
    soulseekEnabled: raw.SOULSEEK_ENABLED,
    ...(soulseekBaseUrl ? { soulseekBaseUrl } : {}),
    ...(raw.SOULSEEK_API_KEY ? { soulseekApiKey: raw.SOULSEEK_API_KEY } : {}),
    soulseekDownloadsDir: resolve(dataDir, raw.SOULSEEK_DOWNLOADS_DIR ?? 'soulseek/downloads'),
  };
}

export function libraryDir(config: AppConfig): string {
  return resolve(config.dataDir, 'library');
}

export function derivedDir(config: AppConfig): string {
  return resolve(config.dataDir, 'derived');
}

export function inboxDir(config: AppConfig): string {
  return resolve(config.dataDir, 'inbox');
}

/** Disposable companion tree for the optional Soulseek acquisition (ADR-0031). */
export function soulseekDir(config: AppConfig): string {
  return resolve(config.dataDir, 'soulseek');
}

/** Worker staging for a completed download before it becomes a synthetic upload. */
export function soulseekStagingDir(config: AppConfig): string {
  return resolve(soulseekDir(config), 'staged');
}
