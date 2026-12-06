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
  uploadCancel: 'berry:upload:cancel',
  uploadCancelAll: 'berry:upload:cancel-all',
  uploadRemove: 'berry:upload:remove',
  uploadClearSettled: 'berry:upload:clear-settled',
  uploadChanged: 'berry:upload:changed',
  uploadSkipped: 'berry:upload:skipped',
  telemetryEnqueue: 'berry:telemetry:enqueue',
  telemetryFlush: 'berry:telemetry:flush',
  settingsClearCache: 'berry:settings:clear-cache',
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
      details: z.record(z.unknown()).optional(),
      requestId: z.string().optional(),
    })
    .passthrough(),
});

export interface IpcFailure {
  code: string;
  status: number | null;
  requestId: string | null;
}

export const ipcFailureSchema = z.object({
  code: z.string(),
  status: z.number().int().nullable(),
  requestId: z.string().nullable(),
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
  list(): Promise<UploadRow[]>;
  retry(input: { id: string }): Promise<IpcResult<UploadRow>>;
  cancel(input: { id: string }): Promise<IpcResult<UploadRow>>;
  remove(input: { id: string }): Promise<IpcResult<null>>;
  clearSettled(): Promise<IpcResult<null>>;
  cancelAll(): Promise<IpcResult<UploadCancelAllResult>>;
  onChange(listener: (rows: UploadRow[]) => void): () => void;
  onSkipped(listener: (skips: UploadSkips) => void): () => void;
}

export interface TelemetryBridge {
  enqueue(event: TelemetryEventInput): void;
  flush(): Promise<void>;
}

export interface SettingsBridge {
  clearCache(): Promise<void>;
}

export interface DesktopApi {
  app: AppInfo;
  files: FilesBridge;
  session: SessionBridge;
  api: ApiBridge;
  uploads: UploadsBridge;
  telemetry: TelemetryBridge;
  settings: SettingsBridge;
}
