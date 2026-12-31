import { z } from 'zod';
import type { components } from './generated/openapi.js';

type Schema = components['schemas'];

/**
 * The IPC surface between the Electron main process and the sandboxed renderer.
 *
 * Both sides import these channel names and input schemas. Main validates every
 * payload before use; preload never exposes ipcRenderer, fs or process.
 */
export const ipcChannels = {
  sessionGet: 'berry:session:get',
  sessionConnect: 'berry:session:connect',
  sessionLogin: 'berry:session:login',
  sessionLogout: 'berry:session:logout',
  sessionChanged: 'berry:session:changed',
  apiRequest: 'berry:api:request',
  uploadAdd: 'berry:upload:add',
  uploadChooseFiles: 'berry:upload:choose-files',
  uploadChooseFolder: 'berry:upload:choose-folder',
  uploadList: 'berry:upload:list',
  uploadRetry: 'berry:upload:retry',
  uploadRetryMany: 'berry:upload:retry-many',
  uploadCancel: 'berry:upload:cancel',
  uploadCancelAll: 'berry:upload:cancel-all',
  uploadRemove: 'berry:upload:remove',
  uploadClearSettled: 'berry:upload:clear-settled',
  /** Carries an `UploadsDelta`, not the whole queue. See `UploadsDelta`. */
  uploadChanged: 'berry:upload:changed',
  uploadSkipped: 'berry:upload:skipped',
  telemetryEnqueue: 'berry:telemetry:enqueue',
  telemetryFlush: 'berry:telemetry:flush',
  settingsClearCache: 'berry:settings:clear-cache',
  autoUpdateGet: 'berry:auto-update:get',
  /** Carries an `AutoUpdateState`, pushed whenever the main-process check changes phase. */
  autoUpdateChanged: 'berry:auto-update:changed',
} as const;

export type IpcChannel = (typeof ipcChannels)[keyof typeof ipcChannels];

export const uuidSchema = z.string().uuid();
const isoUtc = z.string().datetime({ offset: false });

export const healthSchema = z
  .object({
    status: z.literal('ok'),
    version: z.string(),
    uptimeSec: z.number(),
    time: z.string(),
  })
  .passthrough();

export type Health = z.infer<typeof healthSchema>;

export const apiErrorEnvelopeSchema = z.object({
  error: z
    .object({
      code: z.string(),
      message: z.string().optional(),
      details: z.record(z.string(), z.unknown()).optional(),
      requestId: z.string().optional(),
    })
    .passthrough(),
});

export interface IpcFailure {
  code: string;
  status: number | null;
  requestId: string | null;
  /** Structured API error detail (`details`), when the server sent one. Optional and additive. */
  details?: Record<string, unknown> | null;
}

export const ipcFailureSchema = z.object({
  code: z.string(),
  status: z.number().int().nullable(),
  requestId: z.string().nullable(),
  details: z.record(z.string(), z.unknown()).nullable().optional(),
});

export type IpcResult<T> = { ok: true; value: T } | { ok: false; error: IpcFailure };

export type ApiResult<T> =
  | {
      ok: true;
      status: number;
      data: T;
      etag: string | null;
      notModified: boolean;
    }
  | { ok: false; error: IpcFailure };

export const connectInputSchema = z
  .object({ serverUrl: z.string().min(1).max(2048) })
  .strict();

export type ConnectInput = z.infer<typeof connectInputSchema>;

export const loginInputSchema = z
  .object({
    serverUrl: z.string().min(1).max(2048).optional(),
    email: z.string().min(1).max(320),
    password: z.string().min(1).max(512),
  })
  .strict();

export type LoginInput = z.infer<typeof loginInputSchema>;

export const logoutInputSchema = z
  .object({ allDevices: z.boolean().optional() })
  .strict();

export type LogoutInput = z.infer<typeof logoutInputSchema>;

const API_METHODS = ['GET', 'POST', 'PATCH', 'DELETE'] as const;
const FORBIDDEN_API_PREFIXES = ['/auth', '/uploads', '/imports'];

export const apiRequestInputSchema = z
  .object({
    method: z.enum(API_METHODS),
    path: z
      .string()
      .min(1)
      .max(4096)
      .refine(
        (path) =>
          path.startsWith('/') &&
          !path.startsWith('//') &&
          !path.includes('\\') &&
          !path.includes('://') &&
          !path.includes('#') &&
          !/[\r\n]/.test(path) &&
          !path.split('?')[0]?.split('/').includes('..') &&
          !FORBIDDEN_API_PREFIXES.some(
            (prefix) => path === prefix || path.startsWith(`${prefix}/`) || path.startsWith(`${prefix}?`),
          ),
        'path must be an API v1 path without a scheme, host or credential routes',
      ),
    body: z.unknown().optional(),
    idempotencyKey: z.string().uuid().optional(),
  })
  .strict();

export type ApiRequestInput = z.infer<typeof apiRequestInputSchema>;
export type ApiMethod = (typeof API_METHODS)[number];

export interface ConnectResult {
  serverUrl: string;
  health: Health;
  unencrypted: boolean;
}

export interface SessionState {
  signedIn: boolean;
  serverUrl: string | null;
  user: Schema['User'] | null;
  serverInfo: Schema['ServerInfo'] | null;
  deviceId: string;
  encryptionAvailable: boolean;
  mediaBaseUrl: string | null;
}

export interface LogoutResult {
  remoteError: IpcFailure | null;
}

export const UPLOAD_STATUSES = [
  'queued',
  'hashing',
  'uploading',
  'importing',
  'done',
  'failed',
  'duplicate',
  'cancelled',
] as const;

export type UploadStatus = (typeof UPLOAD_STATUSES)[number];

export interface UploadRow {
  id: string;
  serverUrl: string;
  path: string;
  filename: string;
  sizeBytes: number;
  sha256: string | null;
  status: UploadStatus;
  errorCode: string | null;
  trackId: string | null;
  trackTitle: string | null;
  existingTrackId: string | null;
  bytesSent: number;
  receivedBytes: number;
  progress: number;
  resets: number;
  /** Milliseconds until this row may be retried after a 429, or null. */
  retryAfterMs: number | null;
  createdAt: string;
  updatedAt: string;
}

export const uploadStatusSchema = z.enum(UPLOAD_STATUSES);

export const uploadRowSchema = z.object({
  id: uuidSchema,
  serverUrl: z.string(),
  path: z.string(),
  filename: z.string(),
  sizeBytes: z.number().int().nonnegative(),
  sha256: z.string().nullable(),
  status: uploadStatusSchema,
  errorCode: z.string().nullable(),
  trackId: uuidSchema.nullable(),
  trackTitle: z.string().nullable(),
  existingTrackId: uuidSchema.nullable(),
  bytesSent: z.number().int().nonnegative(),
  receivedBytes: z.number().int().nonnegative(),
  progress: z.number().min(0).max(1),
  resets: z.number().int().min(0),
  /**
   * Milliseconds until this row may be retried, after a `429` with `Retry-After`.
   * The transfer is not a failure: it is paused, and the drawer shows one line
   * with this number instead of one red message per file (`DESIGN.md` §7).
   */
  retryAfterMs: z.number().int().nonnegative().nullable(),
  createdAt: z.string(),
  updatedAt: z.string(),
});

export const uploadAddInputSchema = z
  .object({
    paths: z.array(z.string().min(1).max(4096)).min(1).max(500),
    albumHint: z
      .object({
        album: z.string().max(300).optional(),
        albumArtist: z.string().max(300).optional(),
        year: z.number().int().min(1000).max(9999).optional(),
      })
      .strict()
      .optional(),
  })
  .strict();

export type UploadAddInput = z.infer<typeof uploadAddInputSchema>;

export const uploadRowInputSchema = z.object({ id: uuidSchema }).strict();

/**
 * One tick of the queue: the rows that changed since the last tick, and the ids of
 * the rows that no longer exist.
 *
 * The engine used to send every row every 180 ms. At 500 rows that is 236 kB of JSON and
 * a 278 kB structured clone per tick, and a brand-new array of brand-new objects each
 * time, so no consumer could ever bail out on a row that had not changed. A delta is the
 * rows that actually moved, plus a revision that makes a dropped message detectable.
 *
 * `rev` is monotonic and increases by exactly one per delta. A receiver that holds
 * revision `n` and gets `n + 1` can apply it directly; anything else means a message
 * was missed (or a second window is racing the first), and the receiver resyncs from
 * `uploads.list()` rather than guessing. `uploads.list()` stays the full-list source
 * of truth on purpose: the local cache is keyed by server ids and must still drop
 * every entry the server no longer returns (ADR-0007), which only a whole snapshot
 * can prove.
 *
 * `removed` is a tombstone list, not a hint: a receiver drops exactly those ids and
 * nothing else, and never invents a row or a status of its own (ADR-0007, AGENTS §2.2).
 */
export interface UploadsDelta {
  rev: number;
  upserts: UploadRow[];
  removed: string[];
}

/**
 * The whole queue plus the revision it is current at: `uploads.list()`'s payload.
 *
 * A renderer that starts in the middle of a 500-file import is correct from this one
 * call, and the revision is what it compares against the next delta's.
 */
export interface UploadsSnapshot {
  rev: number;
  rows: UploadRow[];
}

export const uploadsDeltaSchema = z
  .object({
    rev: z.number().int().nonnegative(),
    upserts: z.array(uploadRowSchema),
    removed: z.array(uuidSchema),
  })
  .strict();

export const uploadsSnapshotSchema = z
  .object({ rev: z.number().int().nonnegative(), rows: z.array(uploadRowSchema) })
  .strict();

/**
 * "Retry failed", as one request.
 *
 * The ids are the rows the drawer is already showing as retryable; the engine decides
 * per id whether the row may be retried at all and ignores the rest. What changes is
 * the cost: 400 rows was 400 queue rewrites and 400 copies of the whole queue, and it
 * is now one persist flush and one delta. The ceiling is the IPC payload bound, not a
 * queue limit.
 */
export const uploadRetryManyInputSchema = z
  .object({ ids: z.array(uuidSchema).min(1).max(10_000) })
  .strict();

export type UploadRetryManyInput = z.infer<typeof uploadRetryManyInputSchema>;

/** How many rows the batch actually put back in the queue, not how many were sent. */
export interface UploadRetryManyResult {
  retried: number;
}

export const uploadRetryManyResultSchema = z
  .object({ retried: z.number().int().nonnegative() })
  .strict();

/**
 * One selection's worth of files the picker refused, sent once per add.
 *
 * The count exists so the renderer writes one line (`3 files skipped`) instead of a failed row
 * per unsupported file. It is never a failure: nothing was queued and nothing was sent.
 */
export interface UploadSkips {
  skipped: number;
}

export const uploadSkipsSchema = z.object({ skipped: z.number().int().nonnegative() }).strict();

/**
 * How many transfers "Stop all" stopped. One number, so the drawer can leave a
 * single settled line (`Stopped 12 uploads`) instead of a per-row state.
 */
export interface UploadCancelAllResult {
  cancelled: number;
}

export const uploadCancelAllResultSchema = z
  .object({ cancelled: z.number().int().nonnegative() })
  .strict();

export const telemetryEventInputSchema = z
  .object({
    eventId: uuidSchema,
    trackId: uuidSchema,
    startedAt: isoUtc,
    msPlayed: z.number().int().min(0).max(14_400_000),
    /** Playhead offset for multi-device resume; mirrors the contract's additive field. */
    positionMs: z.number().int().min(0).max(14_400_000).optional(),
    completed: z.boolean(),
  })
  .strict();

export type TelemetryEventInput = z.infer<typeof telemetryEventInputSchema>;

export interface AppInfo {
  platform: string;
  version: string;
}

export interface FilesBridge {
  pathForFile(file: File): string | null;
}

export interface SessionBridge {
  get(): Promise<SessionState>;
  connect(input: ConnectInput): Promise<IpcResult<ConnectResult>>;
  login(input: LoginInput): Promise<IpcResult<SessionState>>;
  logout(input: LogoutInput): Promise<IpcResult<LogoutResult>>;
  onChange(listener: (state: SessionState) => void): () => void;
}

export interface ApiBridge {
  request<T = unknown>(input: ApiRequestInput): Promise<ApiResult<T>>;
}

export interface UploadsBridge {
  add(input: UploadAddInput): Promise<IpcResult<UploadRow[]>>;
  chooseFiles(): Promise<IpcResult<UploadRow[]>>;
  chooseFolder(): Promise<IpcResult<UploadRow[]>>;
  /**
   * The full list, rows only. It is the resync payload for a caller that does not
   * need the revision (the E2E helper); the renderer uses `snapshot()`.
   */
  list(): Promise<UploadRow[]>;
  /** The full list plus the revision it is current at: the resync path (ADR-0007). */
  snapshot(): Promise<UploadsSnapshot>;
  retry(input: { id: string }): Promise<IpcResult<UploadRow>>;
  retryMany(input: UploadRetryManyInput): Promise<IpcResult<UploadRetryManyResult>>;
  cancel(input: { id: string }): Promise<IpcResult<UploadRow>>;
  remove(input: { id: string }): Promise<IpcResult<null>>;
  clearSettled(): Promise<IpcResult<null>>;
  cancelAll(): Promise<IpcResult<UploadCancelAllResult>>;
  /** Deltas, not snapshots: `applyUploadsDelta` in the renderer consumes these. */
  onDelta(listener: (delta: UploadsDelta) => void): () => void;
  onSkipped(listener: (skips: UploadSkips) => void): () => void;
}

export interface TelemetryBridge {
  enqueue(event: TelemetryEventInput): void;
  flush(): Promise<void>;
}

export interface SettingsBridge {
  clearCache(): Promise<void>;
}

/**
 * Renderer-visible phase of the desktop auto-update check (main owns the policy, ADR-0022).
 * `off` is the unpackaged/dev state and the `BERRYDISCO_AUTO_UPDATE=off` seam; no version is
 * claimed while the check has not found one.
 */
export const autoUpdateStateSchema = z
  .object({
    status: z.enum(['off', 'idle', 'checking', 'available', 'downloaded', 'error']),
    version: z.string().nullable(),
  })
  .strict();

export type AutoUpdateState = z.infer<typeof autoUpdateStateSchema>;

export interface AutoUpdateBridge {
  get(): Promise<AutoUpdateState>;
  onChange(listener: (state: AutoUpdateState) => void): () => void;
}

export interface DesktopApi {
  app: AppInfo;
  files: FilesBridge;
  session: SessionBridge;
  api: ApiBridge;
  uploads: UploadsBridge;
  telemetry: TelemetryBridge;
  settings: SettingsBridge;
  autoUpdate: AutoUpdateBridge;
}
