import { join } from 'node:path';
import { app, BrowserWindow, Menu, session as electronSession } from 'electron';
import tokens from '@berrydisco/design-tokens/tokens.json';
import { ipcChannels, type UploadsDelta } from '@berrydisco/contracts';
import { APP_URL, rendererOrigins } from '../shared/app-scheme.js';
import { DEFAULT_ALLOWED_CODECS } from '../shared/codecs.js';
import { ApiClient } from './api-client.js';
import { ConfigStore } from './config-store.js';
import { registerIpc } from './ipc.js';
import { registerExternalLinkHandler } from './links.js';
import { registerAppScheme, serveRenderer } from './protocol.js';
import { installSessionGuards, installWebContentsGuards, type GuardContext } from './security.js';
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

// E14: full sandbox for every renderer, regardless of any future `sandbox` preference. CI runs
// GitHub's runners, which cannot install Chromium's setuid helper, so the E2E suite passes
// `--no-sandbox` explicitly (docs/qa/TESTING.md §7.3) and that flag wins here on purpose: it is
// an opt-out for a runner, not a code path a user can reach through the app.
if (!process.argv.includes('--no-sandbox')) app.enableSandbox();

// E5: the privileged scheme must be declared before the app is ready.
registerAppScheme();

const guardContext: GuardContext = {
  appOrigins: rendererOrigins,
  serverOrigins: () => {
    const origin = sessionManager?.serverUrl ?? null;
    return origin === null ? [] : [origin];
  },
};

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
      webviewTag: false,
      nodeIntegrationInWorker: false,
      nodeIntegrationInSubFrames: false,
      webSecurity: true,
      allowRunningInsecureContent: false,
      experimentalFeatures: false,
      spellcheck: false,
      // E14: devtools in a development build only; a packaged client exposes no inspector.
      devTools: !app.isPackaged,
    },
  });

  window.once('ready-to-show', () => window?.show());
  window.on('closed', () => {
    window = null;
  });
  window.on('blur', () => {
    void telemetry?.flush();
  });

  // E1–E3 are installed process-wide in `bootstrap`, not per window.
  const rendererUrl = process.env.ELECTRON_RENDERER_URL;
  if (rendererUrl) {
    void window.loadURL(rendererUrl);
  } else {
    void window.loadURL(APP_URL);
  }
}

function broadcastSession(): void {
  if (!sessionManager || !window || window.isDestroyed()) return;
  window.webContents.send(ipcChannels.sessionChanged, sessionManager.state());
}

function broadcastUploads(delta: UploadsDelta): void {
  if (!window || window.isDestroyed()) return;
  window.webContents.send(ipcChannels.uploadChanged, delta);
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
  uploads.onDelta((delta) => broadcastUploads(delta));

  installSessionGuards(electronSession.defaultSession);
  app.on('web-contents-created', (_event, contents) => {
    installWebContentsGuards(contents, guardContext);
  });
  registerExternalLinkHandler(guardContext);

  Menu.setApplicationMenu(null);

  registerIpc({
    api,
    session: sessionManager,
    uploads,
    telemetry,
    getWindow: () => window,
    // The server's allow-list, cached for the session in the session state; the shared reference
    // set only covers the window before `/server/info` answered.
    allowedCodecs: () => sessionManager?.state().serverInfo?.limits.allowedCodecs ?? DEFAULT_ALLOWED_CODECS,
  });

  if (sessionManager.signedIn) uploads.pump();
  serveRenderer(join(__dirname, '../renderer'));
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
    // Was `console.error('BerryDisco failed to start', error)`, which printed the raw error object:
    // a failed bootstrap can carry a request URL or a header with a token into the main-process
    // log, and `docs/SECURITY.md` forbids secrets in logs. The API and the worker log through pino
    // with `redact` configured; the desktop main process has no such logger, so this is the same
    // redaction applied at the one place it logs a failure.
    console.error(
      'BerryDisco failed to start',
      JSON.stringify({
        name: error instanceof Error ? error.name : typeof error,
        code: (error as NodeJS.ErrnoException | undefined)?.code ?? null,
        message: (error instanceof Error ? error.message : String(error))
          .replace(/(bearer\s+)[\w.~+/=-]+/gi, '$1[redacted]')
          .replace(/([?&](?:token|access_token|refresh_token|idempotency-key|key|sig)=)[^&\s]+/gi, '$1[redacted]'),
      }),
    );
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
