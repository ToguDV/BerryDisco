/**
 * Desktop auto-update: the scheduling and install policy around `electron-updater`.
 *
 * The feed and publication half already exists since v0.1.1 (`docs/ops/CI_CD.md` §8.1): the
 * `release` job attaches `latest-linux.yml`, `latest.yml` and `latest-mac.yml` to the GitHub
 * Release whose tag equals the feed `version`. This module is the consuming half §8.2 specifies:
 * `autoDownload: true`, `autoInstallOnAppQuit` only for a signed build, a check on launch and every
 * 6 h, `allowPrerelease` only for `-rc.` builds, the resolved feed URL logged, and an unsigned-build
 * dialog before an install. ([ADR-0022](../../../../docs/adr/0022-desktop-auto-update.md))
 *
 * Two honesty constraints shape the code:
 *
 *  1. Code signing for macOS and Windows is deferred by the owner (2026-12-10; a procurement
 *     problem, not an engineering one). Today's builds are therefore unsigned, so the default is
 *     `unsignedBuild: true`: a downloaded update is installed only after the user confirms in a
 *     dialog, and `autoInstallOnAppQuit` is never armed in an unsigned build: electron-updater
 *     installs at the next quit whenever that flag is on, and the window between
 *     `update-downloaded` and the dialog's answer is exactly when a quit would install silently —
 *     the outcome the dialog exists to prevent. As defence in depth the flag is also turned off
 *     synchronously before the dialog opens, because electron-updater registers its quit
 *     installer in the same tick as the download event (`dispatchUpdateDownloaded()`, then
 *     `addQuitHandler()`), reading the flag at that moment. The confirmed path calls
 *     `quitAndInstall()` itself, so the flag is not needed there. `docs/ops/CI_CD.md` §8 calls
 *     this the "existing unsigned-build dialog"; no such dialog was in the tree, so it is
 *     implemented here, injected by `index.ts`.
 *  2. Nothing here has been executed against a real install. Squirrel.Mac refuses unsigned
 *     updates and an unnotarized arm64 build does not launch (`docs/ops/CI_CD.md` §8.2), so the
 *     real-install run of the rollback procedure stays pending until signing exists. The unit
 *     tests exercise this module against a fake updater; they are not evidence of an install.
 *
 * The updater is a port (`AutoUpdaterPort`), never the concrete `electron-updater` object, so
 * `auto-update.test.ts` drives the scheduling, prerelease and dialog policy without Electron.
 * `electronAutoUpdaterPort` is the one adapter, and its `electron-updater` import is type-only:
 * loading this module in a test does not load Electron.
 */
import type { AppUpdater, UpdateDownloadedEvent, UpdateInfo } from 'electron-updater';
import type { AutoUpdateState } from '@berrydisco/contracts';
import type { Logger } from './logger.js';

/** How often a running client re-checks the feed: 6 * 60 * 60 * 1000 ms. */
export const UPDATE_CHECK_INTERVAL_MS = 6 * 60 * 60 * 1000;

/** The slice of an update payload the policy reads. Both `electron-updater` event types carry it. */
export interface UpdateLike {
  version: string;
}

/**
 * The slice of the object `checkForUpdates()` resolves with that the policy needs.
 *
 * With `autoDownload: true` the check resolves before the download finishes and carries the
 * in-flight `downloadPromise` (`UpdateCheckResult.downloadPromise` in electron-updater 6.8.11).
 * A failed download (asset 404, bad checksum, connection dropped mid-transfer) rejects it; the
 * failure is also dispatched through `onError`. The rejection is unobserved unless it is handled
 * here, and Node's default unhandled-rejection mode terminates the main process.
 */
export interface CheckForUpdatesResult {
  downloadPromise?: Promise<unknown> | null;
}

/**
 * `allowPrerelease` is true only for `-rc.` builds: a release-candidate install follows the
 * prerelease channel, a stable install never does. `-rc` without the dot, `-beta.` and `-alpha.`
 * are not the channel this repository publishes (`vX.Y.Z-rc.N`, `docs/ops/CI_CD.md` §8.2 staged
 * rollout), so they do not qualify.
 */
export function allowsPrerelease(version: string): boolean {
  return version.includes('-rc.');
}

/** The slice of `electron-updater`'s `AppUpdater` this policy uses; `AppUpdater` satisfies it. */
export interface AutoUpdaterPort {
  autoDownload: boolean;
  autoInstallOnAppQuit: boolean;
  allowPrerelease: boolean;
  checkForUpdates(): Promise<CheckForUpdatesResult | null | undefined>;
  quitAndInstall(): void;
  getFeedURL?: () => string | null | undefined;
  onCheckingForUpdate(listener: () => void): void;
  onUpdateAvailable(listener: (info: UpdateLike) => void): void;
  onUpdateNotAvailable?: (listener: (info: UpdateLike) => void) => void;
  onUpdateDownloaded(listener: (info: UpdateLike) => void): void;
  onError(listener: (error: unknown) => void): void;
}

export interface AutoUpdateDeps {
  updater: AutoUpdaterPort;
  /** The running build's version (`app.getVersion()` in main); drives `allowPrerelease`. */
  version: string;
  /**
   * Whether this process is a packaged install. electron-updater can only check a packaged app,
   * and `index.ts` also folds its `BERRYDISCO_AUTO_UPDATE=off` seam into this flag.
   */
  packaged: boolean;
  /**
   * Whether the running build is unsigned. Defaults to `true` — the safe default while macOS
   * signing/notarization and Windows signing are deferred (owner, 2026-12-10).
   */
  unsignedBuild?: boolean;
  /**
   * Asks before installing an unsigned build; resolves `true` only on an explicit install.
   * Absent means decline. Injected by `index.ts` (the native dialog lives there, with Electron).
   */
  confirmUnsignedInstall?: (info: UpdateLike) => Promise<boolean>;
  log?: Logger;
  /** Renderer-visible phase changes (Settings → Updates). Absent in tests that do not care. */
  onState?: (state: AutoUpdateState) => void;
  /** Timer seam for the tests; the defaults are the real `setInterval`/`clearInterval`. */
  setIntervalFn?: (callback: () => void, intervalMs: number) => unknown;
  clearIntervalFn?: (handle: unknown) => void;
}

export interface AutoUpdateHandle {
  /** Stops the interval. A check already in flight settles; no new check starts after this. */
  stop(): void;
  /** Runs one check now. Resolves `false` when skipped, already in flight, or the check failed. */
  checkNow(): Promise<boolean>;
  /** The latest phase emitted to the renderer bridge; `off` until a packaged check runs. */
  state(): AutoUpdateState;
  readonly intervalMs: number;
}

interface TimerHandle {
  unref?: () => void;
}

/** Structural check for the return of the global `setInterval` (a `Timeout` in Node/Electron main). */
function unref(handle: unknown): void {
  if (typeof handle === 'object' && handle !== null && 'unref' in handle) {
    const candidate = (handle as TimerHandle).unref;
    if (typeof candidate === 'function') candidate.call(handle);
  }
}

/** The resolved feed URL for a log line, or `null` when the updater cannot name one yet. */
function feedUrlOf(updater: AutoUpdaterPort): string | null {
  try {
    return updater.getFeedURL?.() ?? null;
  } catch {
    return null;
  }
}

/**
 * Log fields for the feed URL. `feedPath` is the same URL without its scheme: the desktop
 * logger's path rule (`logger.ts` rule 4) reduces a full `https://…/latest-linux.yml` to
 * `https:<redacted>/latest-linux.yml`, which loses the host and release tag a support log
 * needs. A scheme-less host/path string is not an absolute path to that rule and survives
 * intact; `feedUrl` is kept for callers whose logger does not redact.
 */
function feedLogFields(updater: AutoUpdaterPort): { feedUrl: string | null; feedPath: string | null } {
  const feedUrl = feedUrlOf(updater);
  if (feedUrl === null) return { feedUrl: null, feedPath: null };
  try {
    const parsed = new URL(feedUrl);
    return { feedUrl, feedPath: `${parsed.host}${parsed.pathname}` };
  } catch {
    return { feedUrl, feedPath: feedUrl };
  }
}

/**
 * Starts auto-update for a packaged install: configures the updater, logs the resolved feed URL
 * on every check, checks once at launch and then every {@link UPDATE_CHECK_INTERVAL_MS}.
 *
 * A check failure is logged and swallowed — an unreachable feed must never stop the app from
 * starting or keep it from serving the library (single-user client; the feed is GitHub Releases).
 * Checks never overlap: a tick that arrives while the previous check is in flight is dropped,
 * and the next tick retries.
 */
export function startAutoUpdate(deps: AutoUpdateDeps): AutoUpdateHandle {
  const unsignedBuild = deps.unsignedBuild ?? true;
  const setIntervalFn =
    deps.setIntervalFn ?? ((callback: () => void, intervalMs: number): unknown => setInterval(callback, intervalMs));
  const clearIntervalFn = deps.clearIntervalFn ?? ((handle: unknown): void => clearInterval(handle as ReturnType<typeof setInterval>));

  let stopped = false;
  let timer: unknown = null;
  let inFlight: Promise<boolean> | null = null;
  let current: AutoUpdateState = { status: deps.packaged ? 'idle' : 'off', version: null };
  const emit = (state: AutoUpdateState): void => {
    current = state;
    deps.onState?.(state);
  };

  const checkNow = (): Promise<boolean> => {
    if (!deps.packaged || stopped) return Promise.resolve(false);
    if (inFlight) return Promise.resolve(false);
    const pending = (async (): Promise<boolean> => {
      emit({ status: 'checking', version: current.version });
      try {
        const result = await deps.updater.checkForUpdates();
        // An autoDownload check resolves with the download still in flight. Its rejection is
        // already reported through `onError`, but leaving it unobserved would stop main under
        // Node's default unhandled-rejection mode; this catch is the observer, not the report.
        result?.downloadPromise?.catch(() => undefined);
        return true;
      } catch (error) {
        emit({ status: 'error', version: current.version });
        deps.log?.error('autoupdate.check.failed', { err: error, version: deps.version });
        return false;
      } finally {
        inFlight = null;
      }
    })();
    inFlight = pending;
    return pending;
  };

  if (!deps.packaged) {
    deps.log?.debug('autoupdate.skipped', { reason: 'not-packaged', version: deps.version });
    return { stop: () => undefined, checkNow, state: () => current, intervalMs: UPDATE_CHECK_INTERVAL_MS };
  }

  const { updater } = deps;
  updater.autoDownload = true;
  // Signed builds install at the next quit as §8.2 specifies. An unsigned build never arms that
  // path: a quit while the confirmation dialog is still open would install without an answer, and
  // the version declined in one session would be installed by the next quit after a restart.
  updater.autoInstallOnAppQuit = !unsignedBuild;
  updater.allowPrerelease = allowsPrerelease(deps.version);

  updater.onCheckingForUpdate(() => {
    deps.log?.info('autoupdate.checking', { ...feedLogFields(updater), version: deps.version });
  });
  updater.onUpdateAvailable((info: UpdateLike) => {
    emit({ status: 'available', version: info.version });
    deps.log?.info('autoupdate.available', { ...feedLogFields(updater), version: info.version });
  });
  updater.onUpdateNotAvailable?.((info: UpdateLike) => {
    emit({ status: 'idle', version: info.version });
  });
  updater.onUpdateDownloaded((info: UpdateLike) => {
    void (async (): Promise<void> => {
      // Disarm before the first `await`, so it happens before this event returns to
      // electron-updater: `BaseUpdater.executeDownload` calls `dispatchUpdateDownloaded()` and
      // then `addQuitHandler()` in the same tick, and that handler installs at quit whenever the
      // flag is true. The dialog can stay open indefinitely and the user can quit the app (menu,
      // dock, OS session end) without answering it, so the quit installer must not exist while
      // the question is unanswered. An explicit confirmation calls `quitAndInstall()`; declining
      // — or failing to ask — leaves install-on-quit off for the rest of the session.
      if (unsignedBuild) {
        updater.autoInstallOnAppQuit = false;
        if (stopped) {
          // An unsigned download that completes during the quit sequence must not open the
          // dialog or install; the disarm above also keeps electron-updater from registering
          // its quit installer for this event.
          deps.log?.info('autoupdate.install.skipped', { reason: 'stopped', version: info.version });
          return;
        }
      }
      try {
        emit({ status: 'downloaded', version: info.version });
        if (!unsignedBuild) {
          // Signed build: `autoInstallOnAppQuit` (armed above) installs at the next quit, which is
          // the behaviour §8.2 specifies. No dialog, no immediate quit.
          deps.log?.info('autoupdate.downloaded', { version: info.version });
          return;
        }
        const confirmed = deps.confirmUnsignedInstall
          ? await deps.confirmUnsignedInstall(info)
          : false;
        if (stopped) {
          // The quit began while the dialog was open: answering it now must not install.
          deps.log?.info('autoupdate.install.deferred', { reason: 'stopped', version: info.version });
          return;
        }
        if (!confirmed) {
          // Declined (or no dialog available): never let the quit path install it silently.
          updater.autoInstallOnAppQuit = false;
          deps.log?.info('autoupdate.install.deferred', { version: info.version });
          return;
        }
        deps.log?.info('autoupdate.install.confirmed', { version: info.version });
        updater.quitAndInstall();
      } catch (error) {
        // A dialog that throws declines: unsigned code does not install on a failed question.
        updater.autoInstallOnAppQuit = false;
        deps.log?.error('autoupdate.install.failed', { err: error, version: info.version });
      }
    })();
  });
  updater.onError((error: unknown) => {
    emit({ status: 'error', version: current.version });
    deps.log?.error('autoupdate.error', { err: error, version: deps.version });
  });

  void checkNow();
  timer = setIntervalFn(() => {
    void checkNow();
  }, UPDATE_CHECK_INTERVAL_MS);
  unref(timer);

  return {
    intervalMs: UPDATE_CHECK_INTERVAL_MS,
    checkNow,
    state: (): AutoUpdateState => current,
    stop: (): void => {
      stopped = true;
      if (timer !== null) {
        clearIntervalFn(timer);
        timer = null;
      }
    },
  };
}

/**
 * The one adapter from electron-updater's `AppUpdater` to {@link AutoUpdaterPort}. Type-only
 * import, so this file stays loadable in the unit tests; `index.ts` passes the real
 * `autoUpdater` singleton.
 */
export function electronAutoUpdaterPort(updater: AppUpdater): AutoUpdaterPort {
  const port: AutoUpdaterPort = {
    get autoDownload(): boolean {
      return updater.autoDownload;
    },
    set autoDownload(value: boolean) {
      updater.autoDownload = value;
    },
    get autoInstallOnAppQuit(): boolean {
      return updater.autoInstallOnAppQuit;
    },
    set autoInstallOnAppQuit(value: boolean) {
      updater.autoInstallOnAppQuit = value;
    },
    get allowPrerelease(): boolean {
      return updater.allowPrerelease;
    },
    set allowPrerelease(value: boolean) {
      updater.allowPrerelease = value;
    },
    checkForUpdates: (): Promise<CheckForUpdatesResult | null | undefined> => updater.checkForUpdates(),
    quitAndInstall: (): void => {
      updater.quitAndInstall();
    },
    getFeedURL: (): string | null | undefined => updater.getFeedURL(),
    onCheckingForUpdate: (listener: () => void): void => {
      updater.on('checking-for-update', listener);
    },
    onUpdateAvailable: (listener: (info: UpdateLike) => void): void => {
      updater.on('update-available', (info: UpdateInfo) => listener(info));
    },
    onUpdateDownloaded: (listener: (info: UpdateLike) => void): void => {
      updater.on('update-downloaded', (info: UpdateDownloadedEvent) => listener(info));
    },
    onUpdateNotAvailable: (listener: (info: UpdateLike) => void): void => {
      updater.on('update-not-available', (info: UpdateInfo) => listener(info));
    },
    onError: (listener: (error: unknown) => void): void => {
      updater.on('error', (error: Error) => listener(error));
    },
  };
  return port;
}
