import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi, type Mock } from 'vitest';
import { ZodError } from 'zod';
import {
  ipcChannels,
  type DesktopApi,
  type SessionState,
  type UploadRow,
  type UploadsSnapshot,
} from '@berrydisco/contracts';
import type { ApiClient } from './api-client.js';
import { registerIpc } from './ipc.js';
import type { SessionManager } from './session-manager.js';
import type { TelemetryQueue } from './telemetry.js';
import type { UploadEngine } from './upload-engine.js';

/**
 * `ipc.test.ts` — the IPC contract between the sandboxed renderer, the preload bridge and the
 * Electron main process (`docs/qa/TESTING.md` §7.2).
 *
 * Electron is not launched: `electron` is replaced by a fake IpcMain that captures `.handle`
 * registrations (and, like the real one, refuses a duplicate channel), and the preload module is
 * imported for real so the channels it invokes are the channels this file observes. The one
 * asymmetry that matters in production — a channel added on one side only — fails here, with the
 * channel name in the assertion, instead of at runtime as "no handler registered for
 * berry:…".
 *
 * `docs/api/openapi.yaml` is *not* involved: this is the Electron boundary, and its contract is
 * `packages/contracts/src/ipc.ts`.
 */

const TRUSTED_SENDER = 'app://berrydisco/index.html';
const UNTRUSTED_SENDER = 'https://evil.example/index.html';
const UUID = '3f2a1c4e-5b6d-4e7f-8a9b-0c1d2e3f4a5b';

type Handler = (event: unknown, ...args: unknown[]) => unknown;

const electron = vi.hoisted(() => {
  const handlers = new Map<string, Handler>();
  const invoked: string[] = [];
  const subscribed: string[] = [];
  const sent: Array<{ channel: string; payload: unknown }> = [];
  const state: { exposed: DesktopApi | null } = { exposed: null };

  const ipcMain = {
    handle(channel: string, handler: Handler): void {
      // Electron throws on a second `handle` for one channel; mirroring that turns a
      // double registration into a test failure rather than a silently shadowed handler.
      if (handlers.has(channel)) throw new Error(`duplicate ipcMain.handle for ${channel}`);
      handlers.set(channel, handler);
    },
  };

  const ipcRenderer = {
    invoke(channel: string, ..._args: unknown[]): Promise<unknown> {
      invoked.push(channel);
      // `uploads.list()`/`snapshot()` read `.rows` off this; every other caller ignores the value.
      return Promise.resolve({ rev: 0, rows: [] } satisfies UploadsSnapshot);
    },
    on(channel: string, _listener: (...args: unknown[]) => void): void {
      subscribed.push(channel);
    },
    removeListener(): void {
      // No-op: nothing in the preload asserts on listener removal.
    },
  };

  return {
    handlers,
    invoked,
    subscribed,
    sent,
    state,
    ipcMain,
    ipcRenderer,
    contextBridge: {
      exposeInMainWorld(_key: string, api: DesktopApi): void {
        state.exposed = api;
      },
    },
    dialog: { showOpenDialog: vi.fn(async () => ({ canceled: true, filePaths: [] })) },
    session: { defaultSession: { clearCache: vi.fn(async () => undefined) } },
    webUtils: { getPathForFile: () => null },
  };
});

vi.mock('electron', () => ({
  ipcMain: electron.ipcMain,
  ipcRenderer: electron.ipcRenderer,
  contextBridge: electron.contextBridge,
  dialog: electron.dialog,
  session: electron.session,
  webUtils: electron.webUtils,
}));

const EVENT_CHANNELS = new Set<string>([
  ipcChannels.sessionChanged,
  ipcChannels.uploadChanged,
  ipcChannels.uploadSkipped,
  ipcChannels.autoUpdateChanged,
]);

/** Channels whose handler parses a payload before doing anything else. */
const PAYLOAD_CHANNELS = [
  ipcChannels.sessionConnect,
  ipcChannels.sessionLogin,
  ipcChannels.sessionLogout,
  ipcChannels.apiRequest,
  ipcChannels.uploadAdd,
  ipcChannels.uploadRetry,
  ipcChannels.uploadRetryMany,
  ipcChannels.uploadCancel,
  ipcChannels.uploadRemove,
];

interface Stubs {
  api: { requestResolved: Mock; clearEtagCache: Mock };
  session: { state: Mock; connect: Mock; login: Mock; logout: Mock };
  uploads: {
    pump: Mock;
    addPaths: Mock;
    snapshot: Mock;
    retry: Mock;
    retryMany: Mock;
    cancel: Mock;
    cancelAll: Mock;
    remove: Mock;
    clearSettled: Mock;
  };
  telemetry: { enqueue: Mock; flush: Mock; clear: Mock };
  window: { isDestroyed: () => boolean; webContents: { send: (channel: string, payload: unknown) => void } };
}

function stubRow(): UploadRow {
  return {
    id: UUID,
    serverUrl: 'http://127.0.0.1:18080',
    path: '/tmp/a.mp3',
    filename: 'a.mp3',
    sizeBytes: 10,
    sha256: null,
    status: 'queued',
    errorCode: null,
    trackId: null,
    trackTitle: null,
    existingTrackId: null,
    bytesSent: 0,
    receivedBytes: 0,
    progress: 0,
    resets: 0,
    retryAfterMs: null,
    createdAt: '2026-12-10T00:00:00.000Z',
    updatedAt: '2026-12-10T00:00:00.000Z',
  };
}

function sessionState(): SessionState {
  return {
    signedIn: true,
    serverUrl: 'http://127.0.0.1:18080',
    user: null,
    serverInfo: null,
    deviceId: 'device-1',
    encryptionAvailable: true,
    mediaBaseUrl: 'http://127.0.0.1:1234',
  };
}

function buildStubs(): Stubs {
  return {
    api: {
      requestResolved: vi.fn(),
      clearEtagCache: vi.fn(),
    },
    session: {
      state: vi.fn(() => sessionState()),
      connect: vi.fn(async () => ({ ok: true, value: { serverUrl: 'http://127.0.0.1:18080', health: {}, unencrypted: false } })),
      login: vi.fn(async () => ({ ok: true, value: sessionState() })),
      logout: vi.fn(async () => ({ ok: true, value: { remoteError: null } })),
    },
    uploads: {
      pump: vi.fn(),
      addPaths: vi.fn(async () => [stubRow()]),
      snapshot: vi.fn(() => ({ rev: 4, rows: [stubRow()] })),
      retry: vi.fn(async () => stubRow()),
      retryMany: vi.fn(async (ids: readonly string[]) => ({ retried: ids.length })),
      cancel: vi.fn(async () => stubRow()),
      cancelAll: vi.fn(async () => ({ cancelled: 2 })),
      remove: vi.fn(async () => undefined),
      clearSettled: vi.fn(async () => undefined),
    },
    telemetry: {
      enqueue: vi.fn(),
      flush: vi.fn(async () => undefined),
      clear: vi.fn(),
    },
    window: {
      isDestroyed: () => false,
      webContents: {
        send(channel: string, payload: unknown): void {
          electron.sent.push({ channel, payload });
        },
      },
    },
  };
}

let stubs: Stubs;
let desktop: DesktopApi;
let scratch: string | null = null;

async function loadPreload(): Promise<DesktopApi> {
  if (electron.state.exposed) return electron.state.exposed;
  // The preload installs a capture-phase click interceptor at import time; in the node test
  // environment that is the only DOM surface it touches before `contextBridge` is reached. The
  // listener body (and `navigator.userActivation`) never runs here — the interceptor's own
  // policy lives in `shared/external-links.test.ts`.
  (globalThis as unknown as { window: { addEventListener: () => void } }).window = {
    addEventListener: () => undefined,
  };
  await import('../preload/index.js');
  if (!electron.state.exposed) throw new Error('the preload did not expose window.berry');
  return electron.state.exposed;
}

beforeEach(async () => {
  electron.handlers.clear();
  electron.invoked.length = 0;
  electron.subscribed.length = 0;
  electron.sent.length = 0;
  stubs = buildStubs();
  registerIpc({
    api: stubs.api as unknown as ApiClient,
    session: stubs.session as unknown as SessionManager,
    uploads: stubs.uploads as unknown as UploadEngine,
    telemetry: stubs.telemetry as unknown as TelemetryQueue,
    getWindow: () => stubs.window as never,
    allowedCodecs: () => ['flac', 'mp3'],
    autoUpdateState: () => ({ status: 'idle', version: null }),
  });
  desktop = await loadPreload();
});

afterEach(async () => {
  if (scratch) {
    await rm(scratch, { recursive: true, force: true });
    scratch = null;
  }
});

function handlerFor(channel: string): Handler {
  const handler = electron.handlers.get(channel);
  if (!handler) throw new Error(`no ipcMain handler for ${channel}`);
  return handler;
}

/** Calls a registered handler the way `ipcMain.handle` would, with a sender of `url`. */
function call(channel: string, url: string, ...args: unknown[]): Promise<unknown> | unknown {
  return handlerFor(channel)({ senderFrame: { url } }, ...args);
}

async function invokeTrusted(channel: string, ...args: unknown[]): Promise<unknown> {
  return call(channel, TRUSTED_SENDER, ...args);
}

describe('IPC contract: registration', () => {
  it('registers exactly the request/response channels, once each', () => {
    const requestChannels = Object.values(ipcChannels).filter(
      (channel) => !EVENT_CHANNELS.has(channel),
    );

    expect([...electron.handlers.keys()].sort()).toEqual([...requestChannels].sort());
    // The four main -> renderer channels are events, never invoke targets.
    for (const channel of EVENT_CHANNELS) expect(electron.handlers.has(channel)).toBe(false);
    // 19 handlers, each registered exactly once (`ipcMain.handle` threw otherwise).
    expect(electron.handlers.size).toBe(19);
  });

  it('has a preload call for every handled channel and a handler for every preload call', async () => {
    // Drive the bridge the renderer actually sees, not the channel constant, so a channel named
    // in only one of the two modules is the failure this catches.
    await desktop.session.get();
    await desktop.session.connect({ serverUrl: 'http://127.0.0.1:18080' });
    await desktop.session.login({ email: 'owner@example.com', password: 'correct horse battery' });
    await desktop.session.logout({});
    await desktop.api.request({ method: 'GET', path: '/tracks' });
    await desktop.uploads.add({ paths: ['/tmp/a.mp3'] });
    await desktop.uploads.chooseFiles();
    await desktop.uploads.chooseFolder();
    await desktop.uploads.list();
    await desktop.uploads.snapshot();
    await desktop.uploads.retry({ id: UUID });
    await desktop.uploads.retryMany({ ids: [UUID] });
    await desktop.uploads.cancel({ id: UUID });
    await desktop.uploads.cancelAll();
    await desktop.uploads.remove({ id: UUID });
    await desktop.uploads.clearSettled();
    desktop.telemetry.enqueue({
      eventId: UUID,
      trackId: UUID,
      startedAt: '2026-12-10T00:00:00Z',
      msPlayed: 1_000,
      positionMs: 500,
      completed: false,
    });
    await desktop.telemetry.flush();
    await desktop.settings.clearCache();
    await desktop.autoUpdate.get();

    // Counted per channel: `uploads.list()` and `uploads.snapshot()` are two bridge methods on
    // `uploadList`, so that channel is the only one invoked twice, and a different count names a
    // method wired to the wrong channel rather than a channel with no caller.
    const calls = new Map<string, number>();
    for (const channel of electron.invoked) calls.set(channel, (calls.get(channel) ?? 0) + 1);
    expect([...calls.keys()].sort()).toEqual([...electron.handlers.keys()].sort());
    expect(Object.fromEntries(calls)).toEqual(
      Object.fromEntries(
        [...electron.handlers.keys()].map((channel) => [
          channel,
          channel === ipcChannels.uploadList ? 2 : 1,
        ]),
      ),
    );
  });

  it('subscribes to exactly the main -> renderer event channels', () => {
    desktop.session.onChange(() => undefined);
    desktop.uploads.onDelta(() => undefined);
    desktop.uploads.onSkipped(() => undefined);
    desktop.autoUpdate.onChange(() => undefined);

    expect([...new Set(electron.subscribed)].sort()).toEqual([...EVENT_CHANNELS].sort());
  });
});

describe('IPC contract: sender and payload validation', () => {
  it('refuses every channel for a sender that is not the app', async () => {
    expect(electron.handlers.size).toBeGreaterThan(0);
    for (const channel of electron.handlers.keys()) {
      // Garbage payload on purpose: the sender check must run before any parsing.
      const result = await call(channel, UNTRUSTED_SENDER, null);
      expect(result, channel).toEqual({
        ok: false,
        error: { code: 'forbidden', status: 403, requestId: null },
      });
    }
    // Nothing behind the boundary ran: no upload was queued and nothing was sent to the API.
    expect(stubs.uploads.addPaths).not.toHaveBeenCalled();
    expect(stubs.api.requestResolved).not.toHaveBeenCalled();
    expect(stubs.telemetry.enqueue).not.toHaveBeenCalled();
  });

  it('answers invalid_request for a payload that fails its schema, and touches nothing', async () => {
    for (const channel of PAYLOAD_CHANNELS) {
      const result = await invokeTrusted(channel, null);
      expect(result, channel).toEqual({
        ok: false,
        error: { code: 'invalid_request', status: 422, requestId: null },
      });
    }

    expect(stubs.session.connect).not.toHaveBeenCalled();
    expect(stubs.session.login).not.toHaveBeenCalled();
    expect(stubs.session.logout).not.toHaveBeenCalled();
    expect(stubs.api.requestResolved).not.toHaveBeenCalled();
    expect(stubs.uploads.addPaths).not.toHaveBeenCalled();
    expect(stubs.uploads.retry).not.toHaveBeenCalled();
    expect(stubs.uploads.retryMany).not.toHaveBeenCalled();
    expect(stubs.uploads.cancel).not.toHaveBeenCalled();
    expect(stubs.uploads.remove).not.toHaveBeenCalled();
  });

  it('derives the payload-channel set from the handlers, so a new channel cannot go unvalidated', async () => {
    // `PAYLOAD_CHANNELS` above is a declaration, and a declaration drifts. Ask every handler to
    // parse `null`: the ones that answer `invalid_request` — or reject with a `ZodError`, the one
    // channel with no result to carry an envelope — are the payload channels, and that set must be
    // the declared one. A payload channel added without a row above fails here, with its name.
    const rejecting = new Set<string>();
    for (const channel of electron.handlers.keys()) {
      try {
        const result = await invokeTrusted(channel, null);
        const envelope = result as { error?: { status?: number } } | null;
        if (envelope?.error?.status === 422) rejecting.add(channel);
      } catch (error) {
        if (!(error instanceof ZodError)) throw error;
        rejecting.add(channel);
      }
    }

    expect([...rejecting].sort()).toEqual([...PAYLOAD_CHANNELS, ipcChannels.telemetryEnqueue].sort());
  });

  it('telemetry.enqueue rejects an invalid event rather than queueing it', async () => {
    // The one channel that surfaces a ZodError as a rejected invoke: `telemetry.enqueue` returns
    // nothing to carry an envelope, and the preload swallows the rejection (`.catch`).
    await expect(invokeTrusted(ipcChannels.telemetryEnqueue, null)).rejects.toBeInstanceOf(ZodError);
    expect(stubs.telemetry.enqueue).not.toHaveBeenCalled();
  });
});

describe('IPC contract: behaviour behind the boundary', () => {
  it('refuses a path the OpenAPI document does not define, and credential routes at the schema', async () => {
    expect(await invokeTrusted(ipcChannels.apiRequest, { method: 'GET', path: '/reports' })).toEqual({
      ok: false,
      error: { code: 'not_found', status: 404, requestId: null },
    });

    // The three credential prefixes `apiRequestInputSchema` forbids, one path each: none of them
    // may leave the main process, whatever the method.
    for (const path of ['/auth/login', '/uploads/abc', '/imports/abc']) {
      expect(
        await invokeTrusted(ipcChannels.apiRequest, { method: 'POST', path }),
        path,
      ).toEqual({ ok: false, error: { code: 'invalid_request', status: 422, requestId: null } });
    }

    expect(stubs.api.requestResolved).not.toHaveBeenCalled();
  });

  it('maps an API answer to ApiResult, both directions, forwarding the idempotency key', async () => {
    const key = '8f14e45f-ceea-4e7d-8f37-9c1d6c3b1a2f';
    stubs.api.requestResolved.mockResolvedValueOnce({
      status: 200,
      data: { tracks: [] },
      error: null,
      etag: 'W/"7"',
      notModified: false,
      retryAfterMs: null,
    });

    const success = await invokeTrusted(ipcChannels.apiRequest, {
      method: 'GET',
      path: '/tracks?limit=50',
      idempotencyKey: key,
    });
    expect(success).toEqual({
      ok: true,
      status: 200,
      data: { tracks: [] },
      etag: 'W/"7"',
      notModified: false,
    });
    expect(stubs.api.requestResolved).toHaveBeenCalledTimes(1);
    const [resolved, options] = stubs.api.requestResolved.mock.calls[0] as [
      { operation: string; search: string },
      { method: string; headers?: Record<string, string> },
    ];
    expect(resolved.operation).toBe('listTracks');
    expect(resolved.search).toBe('?limit=50');
    expect(options.headers).toEqual({ 'idempotency-key': key });

    stubs.api.requestResolved.mockResolvedValueOnce({
      status: 403,
      data: null,
      error: { code: 'forbidden', status: 403, requestId: 'req-1', details: null },
      etag: null,
      notModified: false,
      retryAfterMs: null,
    });
    expect(await invokeTrusted(ipcChannels.apiRequest, { method: 'GET', path: '/tracks' })).toEqual({
      ok: false,
      error: { code: 'forbidden', status: 403, requestId: 'req-1' },
    });

    stubs.api.requestResolved.mockResolvedValueOnce({
      status: 404,
      data: null,
      error: {
        code: 'not_found',
        status: 404,
        requestId: 'req-2',
        details: { reason: 'lyrics_pending' },
      },
      etag: null,
      notModified: false,
      retryAfterMs: null,
    });
    expect(
      await invokeTrusted(ipcChannels.apiRequest, { method: 'GET', path: `/tracks/${UUID}/lyrics` }),
    ).toEqual({
      ok: false,
      error: {
        code: 'not_found',
        status: 404,
        requestId: 'req-2',
        details: { reason: 'lyrics_pending' },
      },
    });
  });

  it('validates a queue result against the contract before answering the renderer', async () => {
    stubs.uploads.retryMany.mockResolvedValueOnce({ retried: 3 });
    expect(await invokeTrusted(ipcChannels.uploadRetryMany, { ids: [UUID, UUID, UUID] })).toEqual({
      ok: true,
      value: { retried: 3 },
    });

    // A malformed number is refused here, not rendered as a count in the drawer.
    stubs.uploads.retryMany.mockResolvedValueOnce({ retried: -1 });
    expect(await invokeTrusted(ipcChannels.uploadRetryMany, { ids: [UUID] })).toEqual({
      ok: false,
      error: { code: 'invalid_request', status: 422, requestId: null },
    });
  });

  it('reports a skipped selection once, on the uploadSkipped channel', async () => {
    scratch = await mkdtemp(join(tmpdir(), 'berrydisco-ipc-'));
    await writeFile(join(scratch, 'notes.txt'), 'not audio: ignored, neither queued nor counted');
    await writeFile(join(scratch, 'refused.wma'), 'audio the server would refuse: counted');
    await writeFile(join(scratch, 'a.mp3'), 'not really audio, but the extension is what the walk checks');

    expect(await invokeTrusted(ipcChannels.uploadAdd, { paths: [scratch] })).toEqual({
      ok: true,
      value: [stubRow()],
    });

    // One count for the selection, never a failed row per file (`docs/SECURITY.md` §5 threat 23).
    expect(electron.sent).toEqual([
      { channel: ipcChannels.uploadSkipped, payload: { skipped: 1 } },
    ]);
    const queued = stubs.uploads.addPaths.mock.calls[0]?.[0] as Array<{ path: string }>;
    expect(queued.map((file) => file.path)).toEqual([join(scratch, 'a.mp3')]);
  });
});
