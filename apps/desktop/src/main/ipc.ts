import { dialog, ipcMain, session as electronSession, type BrowserWindow, type IpcMainInvokeEvent } from 'electron';
import { ZodError } from 'zod';
import {
  apiRequestInputSchema,
  connectInputSchema,
  ipcChannels,
  loginInputSchema,
  logoutInputSchema,
  telemetryEventInputSchema,
  uploadAddInputSchema,
  uploadCancelAllResultSchema,
  uploadRetryManyInputSchema,
  uploadRetryManyResultSchema,
  uploadRowInputSchema,
  type ApiResult,
  type AutoUpdateState,
  type IpcFailure,
  type IpcResult,
} from '@berrydisco/contracts';
import { NetworkError, SignedOutError, type ApiClient } from './api-client.js';
import { resolveApiPath } from './api-paths.g.js';
import { isTrustedRendererUrl } from '../shared/external-links.js';
import { rendererOrigins } from '../shared/app-scheme.js';
import { audioExtensions } from '../shared/codecs.js';
import { enqueueSelection } from './selection.js';
import type { SessionManager } from './session-manager.js';
import type { TelemetryQueue } from './telemetry.js';
import type { UploadEngine } from './upload-engine.js';

interface IpcContext {
  api: ApiClient;
  session: SessionManager;
  uploads: UploadEngine;
  telemetry: TelemetryQueue;
  getWindow: () => BrowserWindow | null;
  /** `limits.allowedCodecs` from `GET /server/info`: the one list of what the picker offers. */
  allowedCodecs: () => readonly string[];
  /** Latest auto-update phase for the renderer's Settings → Updates row (ADR-0022). */
  autoUpdateState: () => AutoUpdateState;
}

function toFailure(error: unknown): IpcFailure {
  if (error instanceof ZodError) return { code: 'invalid_request', status: 422, requestId: null };
  if (error instanceof SignedOutError) return { code: 'invalid_grant', status: 401, requestId: null };
  if (error instanceof NetworkError) return { code: error.code, status: null, requestId: null };
  if (error instanceof Error) {
    if (
      error.message === 'upload_not_found' ||
      error.message === 'upload_not_retryable' ||
      error.message === 'upload_not_cancellable'
    ) {
      return { code: 'conflict', status: 409, requestId: null };
    }
    if (error.message === 'invalid_url') {
      return { code: 'invalid_request', status: 400, requestId: null };
    }
  }
  return { code: 'internal_error', status: null, requestId: null };
}

function ok<T>(value: T): IpcResult<T> {
  return { ok: true, value };
}

function bad(error: unknown): IpcResult<never> {
  return { ok: false, error: toFailure(error) };
}

function fromApi<T>(response: Awaited<ReturnType<ApiClient['request']>>): ApiResult<T> {
  if (response.error) {
    return {
      ok: false,
      error: {
        code: response.error.code,
        status: response.error.status,
        requestId: response.error.requestId,
        ...(response.error.details ? { details: response.error.details } : {}),
      },
    };
  }
  return {
    ok: true,
    status: response.status,
    data: response.data as T,
    etag: response.etag,
    notModified: response.notModified,
  };
}

function isTrusted(event: IpcMainInvokeEvent): boolean {
  // E8: the sender must be a document of this app — the packaged `app://` renderer or the dev
  // server. `file://` used to be trusted by prefix match; the renderer is not served from it any
  // more (E5), so nothing local is trusted by default.
  return isTrustedRendererUrl(event.senderFrame?.url ?? '', rendererOrigins());
}

export function registerIpc(context: IpcContext): void {
  const { api, session, uploads, telemetry, getWindow } = context;

  const reportSkipped = (skipped: number): void => {
    const target = getWindow();
    if (!target || target.isDestroyed()) return;
    target.webContents.send(ipcChannels.uploadSkipped, { skipped });
  };

  // Every path into the queue passes through the extension pre-filter, so an unsupported file is
  // never queued and never becomes a failed row (`docs/SECURITY.md` §5 threat 23; ADR-0005).
  const queueSelection = (paths: string[], albumHint?: { album?: string; albumArtist?: string; year?: number }) =>
    enqueueSelection(paths, {
      allowedCodecs: context.allowedCodecs(),
      addPaths: (files) => uploads.addPaths(files, albumHint),
      reportSkipped,
    });

  const handle = (channel: string, handler: (event: IpcMainInvokeEvent, ...args: unknown[]) => Promise<unknown> | unknown): void => {
    ipcMain.handle(channel, async (event, ...args) => {
      if (!isTrusted(event)) return { ok: false, error: { code: 'forbidden', status: 403, requestId: null } };
      return handler(event, ...args);
    });
  };

  handle(ipcChannels.sessionGet, () => session.state());

  handle(ipcChannels.sessionConnect, async (_event, raw) => {
    try {
      const input = connectInputSchema.parse(raw);
      const result = await session.connect(input);
      return result.ok ? ok(result.value) : { ok: false, error: result.error };
    } catch (error) {
      return bad(error);
    }
  });

  handle(ipcChannels.sessionLogin, async (_event, raw) => {
    try {
      const input = loginInputSchema.parse(raw);
      const result = await session.login(input);
      if (!result.ok) return { ok: false, error: result.error } satisfies IpcResult<never>;
      uploads.pump();
      return ok(result.value);
    } catch (error) {
      return bad(error);
    }
  });

  handle(ipcChannels.sessionLogout, async (_event, raw) => {
    try {
      const input = logoutInputSchema.parse(raw);
      const result = await session.logout(input.allDevices === true);
      telemetry.clear();
      return result.ok ? ok(result.value) : { ok: false, error: result.error };
    } catch (error) {
      return bad(error);
    }
  });

  handle(ipcChannels.apiRequest, async (_event, raw) => {
    try {
      const input = apiRequestInputSchema.parse(raw);
      // The renderer names a route the way the contract writes one; a path that is not in
      // `docs/api/openapi.yaml` is refused here instead of being sent and 404'd, and the route it
      // resolves to is the one `ApiClient` builds (ADR-0014).
      const resolved = resolveApiPath(input.path);
      if (!resolved) {
        return { ok: false, error: { code: 'not_found', status: 404, requestId: null } } satisfies ApiResult<never>;
      }
      const response = await api.requestResolved(resolved, {
        method: input.method,
        body: input.body,
        ...(input.idempotencyKey ? { headers: { 'idempotency-key': input.idempotencyKey } } : {}),
      });
      return fromApi(response);
    } catch (error) {
      return { ok: false, error: toFailure(error) } satisfies ApiResult<never>;
    }
  });

  // The full queue plus the revision: the resync path for a renderer that missed a
  // delta (`UploadsDelta`), and the only way to learn which rows no longer exist
  // server-side (ADR-0007).
  handle(ipcChannels.uploadList, () => uploads.snapshot());

  handle(ipcChannels.uploadAdd, async (_event, raw) => {
    try {
      const input = uploadAddInputSchema.parse(raw);
      return ok(await queueSelection(input.paths, input.albumHint));
    } catch (error) {
      return bad(error);
    }
  });

  handle(ipcChannels.uploadChooseFiles, async () => {
    try {
      // One filter, the server's list: no "All files" entry, because the only file it could add
      // is one the server refuses at import.
      const options = {
        title: 'Choose audio files',
        properties: ['openFile', 'multiSelections'] as const,
        filters: [{ name: 'Audio', extensions: audioExtensions(context.allowedCodecs()) }],
      };
      const window = getWindow();
      const result = window
        ? await dialog.showOpenDialog(window, { ...options, properties: [...options.properties] })
        : await dialog.showOpenDialog({ ...options, properties: [...options.properties] });
      if (result.canceled || result.filePaths.length === 0) return ok([]);
      return ok(await queueSelection(result.filePaths));
    } catch (error) {
      return bad(error);
    }
  });

  handle(ipcChannels.uploadChooseFolder, async () => {
    try {
      const window = getWindow();
      const options = {
        title: 'Choose a folder',
        properties: ['openDirectory', 'multiSelections'] as const,
      };
      const result = window
        ? await dialog.showOpenDialog(window, { ...options, properties: [...options.properties] })
        : await dialog.showOpenDialog({ ...options, properties: [...options.properties] });
      if (result.canceled || result.filePaths.length === 0) return ok([]);
      return ok(await queueSelection(result.filePaths));
    } catch (error) {
      return bad(error);
    }
  });

  handle(ipcChannels.uploadRetry, async (_event, raw) => {
    try {
      const { id } = uploadRowInputSchema.parse(raw);
      return ok(await uploads.retry(id));
    } catch (error) {
      return bad(error);
    }
  });

  // "Retry failed": one request for the whole batch, so 400 failed rows are one queue
  // write and one delta instead of 400 of each.
  handle(ipcChannels.uploadRetryMany, async (_event, raw) => {
    try {
      const { ids } = uploadRetryManyInputSchema.parse(raw);
      const result = uploadRetryManyResultSchema.parse(await uploads.retryMany(ids));
      return ok(result);
    } catch (error) {
      return bad(error);
    }
  });

  handle(ipcChannels.uploadCancel, async (_event, raw) => {
    try {
      const { id } = uploadRowInputSchema.parse(raw);
      return ok(await uploads.cancel(id));
    } catch (error) {
      return bad(error);
    }
  });

  // "Stop all": no payload to validate, because the engine owns which rows are
  // pending — a renderer-supplied id list would be a second owner of the queue.
  handle(ipcChannels.uploadCancelAll, async () => {
    try {
      const result = uploadCancelAllResultSchema.parse(await uploads.cancelAll());
      return ok(result);
    } catch (error) {
      return bad(error);
    }
  });

  handle(ipcChannels.uploadRemove, async (_event, raw) => {
    try {
      const { id } = uploadRowInputSchema.parse(raw);
      await uploads.remove(id);
      return ok(null);
    } catch (error) {
      return bad(error);
    }
  });

  handle(ipcChannels.uploadClearSettled, async () => {
    try {
      await uploads.clearSettled();
      return ok(null);
    } catch (error) {
      return bad(error);
    }
  });

  handle(ipcChannels.telemetryEnqueue, (_event, raw) => {
    const event = telemetryEventInputSchema.parse(raw);
    telemetry.enqueue(event);
    return null;
  });

  handle(ipcChannels.telemetryFlush, async () => {
    await telemetry.flush();
    return null;
  });

  handle(ipcChannels.settingsClearCache, async () => {
    await electronSession.defaultSession.clearCache();
    api.clearEtagCache();
    return null;
  });

  handle(ipcChannels.autoUpdateGet, () => context.autoUpdateState());
}
