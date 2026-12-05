import { join } from 'node:path';
import { app, BrowserWindow, Menu, session as electronSession, shell } from 'electron';
import tokens from '@berrydisco/design-tokens/tokens.json';
import { ipcChannels } from '@berrydisco/contracts';
import { ApiClient } from './api-client.js';
import { ConfigStore } from './config-store.js';
import { registerIpc } from './ipc.js';
import { SessionManager } from './session-manager.js';
import { startStreamProxy, type StreamProxy } from './stream-proxy.js';
import { TelemetryQueue } from './telemetry.js';
import { TokenStore } from './token-store.js';
import { UploadEngine } from './upload-engine.js';

// Test seam for the scripted E2E suite (docs/qa/TESTING.md §7.3): each run gets its own
// profile so a token or a remembered server from a previous run cannot leak in. Unset in
// normal use, where Electron's default userData path applies.
const userDataOverride = process.env.BERRYDISCO_USER_DATA_DIR;
if (userDataOverride) {
  app.setPath('userData', userDataOverride);
  app.setPath('sessionData', userDataOverride);
}

const canvas = String(tokens['color.surface.canvas']);
let window: BrowserWindow | null = null;
let proxy: StreamProxy | null = null;
let uploads: UploadEngine | null = null;
let telemetry: TelemetryQueue | null = null;
let sessionManager: SessionManager | null = null;
let quitting = false;

function createWindow(): void {
  window = new BrowserWindow({
    width: 1280,
    height: 800,
    minWidth: 1024,
    minHeight: 720,
    show: false,
    title: 'BerryDisco',
    backgroundColor: canvas,
    webPreferences: {
      preload: join(__dirname, '../preload/index.js'),
      contextIsolation: true,
      sandbox: true,
      nodeIntegration: false,
      nodeIntegrationInWorker: false,
      webSecurity: true,
      allowRunningInsecureContent: false,
      spellcheck: false,
    },
  });

  window.once('ready-to-show', () => window?.show());
  window.on('closed', () => {
    window = null;
  });
  window.on('blur', () => {
    void telemetry?.flush();
  });

  const contents = window.webContents;
  contents.setWindowOpenHandler(() => ({ action: 'deny' }));
  contents.on('will-navigate', (event, url) => {
    if (url !== contents.getURL()) {
      event.preventDefault();
      if (url.startsWith('https://')) void shell.openExternal(url);
    }
  });

  const rendererUrl = process.env.ELECTRON_RENDERER_URL;
  if (rendererUrl) {
    void window.loadURL(rendererUrl);
  } else {
    void window.loadFile(join(__dirname, '../renderer/index.html'));
  }
}

function broadcastSession(): void {
  if (!sessionManager || !window || window.isDestroyed()) return;
  window.webContents.send(ipcChannels.sessionChanged, sessionManager.state());
}

function broadcastUploads(rows: unknown): void {
  if (!window || window.isDestroyed()) return;
  window.webContents.send(ipcChannels.uploadChanged, rows);
}

async function bootstrap(): Promise<void> {
  const userData = app.getPath('userData');
  const config = new ConfigStore(userData);
  const tokenStore = new TokenStore(userData);
  const api = new ApiClient(tokenStore);
  sessionManager = new SessionManager(config, tokenStore, api);
  await sessionManager.init();

  uploads = new UploadEngine(userData, api, sessionManager);
  await uploads.init();
  telemetry = new TelemetryQueue(api, () => config.deviceId);

  proxy = await startStreamProxy(api);
  sessionManager.setMediaBaseUrl(proxy.baseUrl);

  sessionManager.onChange((state) => {
    broadcastSession();
    if (state.signedIn) uploads?.pump();
    else telemetry?.clear();
  });
  uploads.onChange((rows) => broadcastUploads(rows));

  electronSession.defaultSession.setPermissionRequestHandler((_contents, _permission, callback) => {
    callback(false);
  });
  electronSession.defaultSession.setPermissionCheckHandler(() => false);

  Menu.setApplicationMenu(null);

  registerIpc({
    api,
    session: sessionManager,
    uploads,
    telemetry,
    getWindow: () => window,
    allowedFilter: () => sessionManager?.state().serverInfo?.limits.allowedCodecs ?? [
      'flac',
      'mp3',
      'm4a',
      'aac',
      'ogg',
      'opus',
      'wav',
      'aiff',
    ],
  });

  if (sessionManager.signedIn) uploads.pump();
  createWindow();
}

const gotLock = app.requestSingleInstanceLock();
if (!gotLock) {
  app.quit();
} else {
  app.on('second-instance', () => {
    if (window) {
      if (window.isMinimized()) window.restore();
      window.focus();
    }
  });

  void app.whenReady().then(bootstrap).catch((error: unknown) => {
    console.error('BerryDisco failed to start', error);
    app.quit();
  });
}

app.on('activate', () => {
  if (BrowserWindow.getAllWindows().length === 0) createWindow();
});

app.on('window-all-closed', () => {
  app.quit();
});

app.on('before-quit', (event) => {
  if (quitting) return;
  quitting = true;
  event.preventDefault();
  void (async () => {
    try {
      await telemetry?.flushWithTimeout(2_000);
      await uploads?.close();
      await proxy?.close();
    } finally {
      app.quit();
    }
  })();
});
