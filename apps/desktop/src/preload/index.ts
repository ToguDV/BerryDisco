import { contextBridge, ipcRenderer, webUtils } from 'electron';
import {
  ipcChannels,
  type ApiRequestInput,
  type ApiResult,
  type AutoUpdateState,
  type DesktopApi,
  type IpcResult,
  type SessionState,
  type UploadRetryManyResult,
  type UploadRow,
  type UploadsDelta,
  type UploadsSnapshot,
  type UploadSkips,
} from '@berrydisco/contracts';
import { installExternalLinkInterceptor } from './links.js';

function subscribe<T>(channel: string, listener: (payload: T) => void): () => void {
  const wrapped = (_event: Electron.IpcRendererEvent, payload: T): void => listener(payload);
  ipcRenderer.on(channel, wrapped);
  return () => {
    ipcRenderer.removeListener(channel, wrapped);
  };
}

const api: DesktopApi = {
  app: {
    platform: process.platform,
    version: process.versions.electron ?? '0',
  },
  files: {
    pathForFile(file: File): string | null {
      try {
        return webUtils.getPathForFile(file) || null;
      } catch {
        return null;
      }
    },
  },
  session: {
    get: (): Promise<SessionState> => ipcRenderer.invoke(ipcChannels.sessionGet),
    connect: (input) => ipcRenderer.invoke(ipcChannels.sessionConnect, input),
    login: (input) => ipcRenderer.invoke(ipcChannels.sessionLogin, input),
    logout: (input) => ipcRenderer.invoke(ipcChannels.sessionLogout, input),
    onChange: (listener) => subscribe<SessionState>(ipcChannels.sessionChanged, listener),
  },
  api: {
    request: <T = unknown>(input: ApiRequestInput): Promise<ApiResult<T>> =>
      ipcRenderer.invoke(ipcChannels.apiRequest, input),
  },
  uploads: {
    add: (input) => ipcRenderer.invoke(ipcChannels.uploadAdd, input),
    chooseFiles: () => ipcRenderer.invoke(ipcChannels.uploadChooseFiles),
    chooseFolder: () => ipcRenderer.invoke(ipcChannels.uploadChooseFolder),
    list: async (): Promise<UploadRow[]> => {
      const snapshot = (await ipcRenderer.invoke(ipcChannels.uploadList)) as UploadsSnapshot;
      return snapshot.rows;
    },
    snapshot: (): Promise<UploadsSnapshot> => ipcRenderer.invoke(ipcChannels.uploadList),
    retry: (input): Promise<IpcResult<UploadRow>> =>
      ipcRenderer.invoke(ipcChannels.uploadRetry, input),
    retryMany: (input): Promise<IpcResult<UploadRetryManyResult>> =>
      ipcRenderer.invoke(ipcChannels.uploadRetryMany, input),
    cancel: (input): Promise<IpcResult<UploadRow>> =>
      ipcRenderer.invoke(ipcChannels.uploadCancel, input),
    cancelAll: () => ipcRenderer.invoke(ipcChannels.uploadCancelAll),
    remove: (input) => ipcRenderer.invoke(ipcChannels.uploadRemove, input),
    clearSettled: () => ipcRenderer.invoke(ipcChannels.uploadClearSettled),
    onDelta: (listener) => subscribe<UploadsDelta>(ipcChannels.uploadChanged, listener),
    onSkipped: (listener) => subscribe<UploadSkips>(ipcChannels.uploadSkipped, listener),
  },
  telemetry: {
    enqueue: (event) => {
      void ipcRenderer.invoke(ipcChannels.telemetryEnqueue, event).catch(() => undefined);
    },
    flush: () => ipcRenderer.invoke(ipcChannels.telemetryFlush),
  },
  settings: {
    clearCache: () => ipcRenderer.invoke(ipcChannels.settingsClearCache),
  },
  autoUpdate: {
    get: (): Promise<AutoUpdateState> => ipcRenderer.invoke(ipcChannels.autoUpdateGet),
    onChange: (listener) => subscribe<AutoUpdateState>(ipcChannels.autoUpdateChanged, listener),
  },
};

contextBridge.exposeInMainWorld('berry', api);

// External links go through main, never through this window's own navigation (SECURITY §4.1 E7).
installExternalLinkInterceptor();
