import { join } from 'node:path';
import { app, BrowserWindow, dialog, Menu, session as electronSession } from 'electron';
import { autoUpdater } from 'electron-updater';
import tokens from '@berrydisco/design-tokens/tokens.json';
import { ipcChannels, type UploadsDelta } from '@berrydisco/contracts';
import { APP_URL, rendererOrigins } from '../shared/app-scheme.js';
import { DEFAULT_ALLOWED_CODECS } from '../shared/codecs.js';
import { electronAutoUpdaterPort, startAutoUpdate, type AutoUpdateHandle } from './auto-update.js';
import { ApiClient } from './api-client.js';
import { ConfigStore } from './config-store.js';
import { registerIpc } from './ipc.js';
import { logger } from './logger.js';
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

// Second test seam for the same suite (docs/qa/TESTING.md §7.3): `hidden` keeps the window off
// the machine running the journeys, which may be the maintainer's own desktop (ADR-0020). A
// hidden window is backgrounded by Chromium, which would pause `requestAnimationFrame` and
// throttle timers under Playwright's actionability checks, so throttling is switched off with
// the window. Unset in normal use, where the window is shown once it is ready.
const hiddenWindow = process.env.BERRYDISCO_E2E_WINDOW === 'hidden';

const canvas = String(tokens['color.surface.canvas']);
let window: BrowserWindow | null = null;
let proxy: StreamProxy | null = null;
let uploads: UploadEngine | null = null;
let telemetry: TelemetryQueue | null = null;
let sessionManager: SessionManager | null = null;
let autoUpdate: AutoUpdateHandle | null = null;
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
      // Same value as Electron's default in normal use; see `BERRYDISCO_E2E_WINDOW` above.
      backgroundThrottling: !hiddenWindow,
    },
  });

  // See `BERRYDISCO_E2E_WINDOW` above: the E2E suite leaves the window unmapped.
  if (!hiddenWindow) window.once('ready-to-show', () => window?.show());
  // Renderer-load evidence for the packaging smoke (`scripts/smoke-desktop-package.mjs`):
  // `desktop.ready` below proves the main process booted, not that the renderer loaded.
  // A main-frame load failure or a gone renderer is logged as `desktop.renderer.failed`,
  // which the smoke fails on; a completed load logs `desktop.renderer.ready`. A renderer
  // script that throws on mount can still pass both — that remains the Playwright journeys'
  // to catch (TESTING §7.4).
  window.webContents.on('did-finish-load', () => {
    logger.info('desktop.renderer.ready');
  });
  window.webContents.on('did-fail-load', (_event, errorCode, errorDescription, _validatedURL, isMainFrame) => {
    if (!isMainFrame) return;
    logger.error('desktop.renderer.failed', { errorCode, errorDescription });
  });
  window.webContents.on('render-process-gone', (_event, details) => {
    logger.error('desktop.renderer.failed', { reason: details.reason });
  });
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
    autoUpdateState: () => autoUpdate?.state() ?? { status: 'off', version: null },
  });

  if (sessionManager.signedIn) uploads.pump();
  serveRenderer(join(__dirname, '../renderer'));
  createWindow();

  // Desktop auto-update (ADR-0022, docs/ops/CI_CD.md §8.2). The dialog is the unsigned-build
  // confirmation §8.2 requires before an install: today's builds are unsigned (macOS signing
  // and Windows signing are deferred by the owner, 2026-12-10), so `unsignedBuild` stays true and
  // `auto-update.ts` never arms install-on-quit for it — no silent install, including while the
  // dialog is open. `BERRYDISCO_AUTO_UPDATE=off` is a test seam beside the two above: the E2E
  // journeys launch the packaged binary and must not phone the update feed.
  autoUpdate = startAutoUpdate({
    updater: electronAutoUpdaterPort(autoUpdater),
    version: app.getVersion(),
    packaged: app.isPackaged && process.env.BERRYDISCO_AUTO_UPDATE !== 'off',
    unsignedBuild: true,
    log: logger,
    onState: (state) => {
      if (window && !window.isDestroyed()) {
        window.webContents.send(ipcChannels.autoUpdateChanged, state);
      }
    },
    confirmUnsignedInstall: async (info) => {
      const options = {
        type: 'warning' as const,
        buttons: ['Install update', 'Later'],
        defaultId: 1,
        cancelId: 1,
        title: 'Update ready',
        message: `BerryDisco ${info.version} is ready to install.`,
        detail: 'This build is unsigned.',
      };
      const result =
        window && !window.isDestroyed()
          ? await dialog.showMessageBox(window, options)
          : await dialog.showMessageBox(options);
      return result.response === 0;
    },
  });
  // One line at the end of boot, so a support log shows which build started, whether the vault was
  // available and whether a session was restored — the three facts every desktop bug report asks.
  logger.info('desktop.ready', {
    packaged: app.isPackaged,
    // The packaging smoke fails when this is true under `BERRYDISCO_E2E_WINDOW=hidden`:
    // ADR-0020 makes an unmapped window a hard rule, and the env string alone must not be
    // the only thing standing between an unattended run and a mapped window.
    windowVisible: window?.isVisible() ?? false,
    signedIn: sessionManager.signedIn,
    encryptionAvailable: tokenStore.encryptionAvailable(),
    uploads: uploads.snapshot().rows.length,
  });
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
    // a failed bootstrap can carry a request URL, a header with a token or a library path into the
    // main-process log. `docs/SECURITY.md` invariant 3 forbids the token; the path is the stricter
    // reading `logger.ts` documents. The redaction lives there now, so every line this process
    // writes goes through it, not only this one.
    logger.error('desktop.boot.failed', { err: error });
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
      autoUpdate?.stop();
      await telemetry?.flushWithTimeout(2_000);
      await uploads?.close();
      await proxy?.close();
    } finally {
      app.quit();
    }
  })();
});
