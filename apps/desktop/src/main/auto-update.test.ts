/**
 * The auto-update policy against a fake updater: scheduling, prerelease gating, feed logging and
 * the unsigned-install dialog ([ADR-0022](../../../../docs/adr/0022-desktop-auto-update.md)).
 *
 * These tests would fail without `auto-update.ts`: the module is the only place the 6 h interval,
 * the `-rc.` rule, the "an unsigned build never arms `autoInstallOnAppQuit` (and it is disarmed
 * synchronously before the dialog)" rule (a quit while the question is on screen must not
 * install), the decline rule and the observed `downloadPromise` rejection rule exist. They prove
 * the policy, not an install — a real packaged install has not been run (signing is deferred,
 * owner 2026-12-10), and no test here claims otherwise.
 */
import { describe, expect, it, vi } from 'vitest';
import { createLogger, type LogFields, type Logger, type LogLevelName } from './logger.js';
import {
  allowsPrerelease,
  startAutoUpdate,
  UPDATE_CHECK_INTERVAL_MS,
  type AutoUpdaterPort,
  type CheckForUpdatesResult,
  type UpdateLike,
} from './auto-update.js';

interface LogRecord {
  level: string;
  msg: string;
  fields?: LogFields;
}

/** A `Logger` that records instead of writing, so a test asserts on the exact log calls. */
class FakeLogger implements Logger {
  readonly level: LogLevelName = 'debug';
  readonly records: LogRecord[] = [];

  private record(level: string, msg: string, fields?: LogFields): void {
    this.records.push(fields ? { level, msg, fields } : { level, msg });
  }

  debug(msg: string, fields?: LogFields): void {
    this.record('debug', msg, fields);
  }

  info(msg: string, fields?: LogFields): void {
    this.record('info', msg, fields);
  }

  warn(msg: string, fields?: LogFields): void {
    this.record('warn', msg, fields);
  }

  error(msg: string, fields?: LogFields): void {
    this.record('error', msg, fields);
  }

  child(): Logger {
    return this;
  }

  find(msg: string): LogRecord | undefined {
    return this.records.find((entry) => entry.msg === msg);
  }
}

type Listener = (payload: never) => void;

/** A fake `AppUpdater`: records registrations and checks, and lets a test fire the events. */
class FakeUpdater implements AutoUpdaterPort {
  autoDownload = false;
  autoInstallOnAppQuit = false;
  allowPrerelease = false;

  readonly listeners = new Map<string, Listener[]>();
  checkCalls = 0;
  quitAndInstallCalls = 0;
  feedUrl: string | null = 'https://github.com/ToguDV/BerryDisco/releases/download/v0.2.0/latest-linux.yml';
  checkImpl: () => Promise<CheckForUpdatesResult | null | undefined> = () => Promise.resolve(null);

  checkForUpdates(): Promise<CheckForUpdatesResult | null | undefined> {
    this.checkCalls += 1;
    return this.checkImpl();
  }

  quitAndInstall(): void {
    this.quitAndInstallCalls += 1;
  }

  getFeedURL(): string | null {
    return this.feedUrl;
  }

  private add(event: string, listener: Listener): void {
    const existing = this.listeners.get(event) ?? [];
    existing.push(listener);
    this.listeners.set(event, existing);
  }

  onCheckingForUpdate(listener: () => void): void {
    this.add('checking-for-update', listener as Listener);
  }

  onUpdateAvailable(listener: (info: UpdateLike) => void): void {
    this.add('update-available', listener as Listener);
  }

  onUpdateNotAvailable(listener: (info: UpdateLike) => void): void {
    this.add('update-not-available', listener as Listener);
  }

  onUpdateDownloaded(listener: (info: UpdateLike) => void): void {
    this.add('update-downloaded', listener as Listener);
  }

  onError(listener: (error: unknown) => void): void {
    this.add('error', listener as Listener);
  }

  emitChecking(): void {
    for (const listener of this.listeners.get('checking-for-update') ?? []) listener(undefined as never);
  }

  emitAvailable(info: UpdateLike): void {
    for (const listener of this.listeners.get('update-available') ?? []) listener(info as never);
  }

  emitNotAvailable(info: UpdateLike): void {
    for (const listener of this.listeners.get('update-not-available') ?? []) listener(info as never);
  }

  emitDownloaded(info: UpdateLike): void {
    for (const listener of this.listeners.get('update-downloaded') ?? []) listener(info as never);
  }

  emitError(error: unknown): void {
    for (const listener of this.listeners.get('error') ?? []) listener(error as never);
  }
}

interface Harness {
  updater: FakeUpdater;
  log: FakeLogger;
  /** The interval callback `startAutoUpdate` registered, or `null` if it never did. */
  tick: () => void;
  intervalMs: number | null;
  clearedWith: unknown[];
  stop: () => void;
  checkNow: () => Promise<boolean>;
  state: () => { status: string; version: string | null };
  states: Array<{ status: string; version: string | null }>;
}

/** Starts the policy against fakes, capturing the timer instead of using a real one. */
function start(overrides: {
  version?: string;
  packaged?: boolean;
  unsignedBuild?: boolean;
  log?: Logger;
  confirmUnsignedInstall?: (info: UpdateLike) => Promise<boolean>;
  states?: Array<{ status: string; version: string | null }>;
} = {}): Harness {
  const updater = new FakeUpdater();
  const fakeLog = new FakeLogger();
  const log = overrides.log ?? fakeLog;
  let tick: () => void = () => undefined;
  let intervalMs: number | null = null;
  const clearedWith: unknown[] = [];
  const handle = startAutoUpdate({
    updater,
    log,
    version: overrides.version ?? '0.2.0',
    packaged: overrides.packaged ?? true,
    unsignedBuild: overrides.unsignedBuild,
    confirmUnsignedInstall: overrides.confirmUnsignedInstall,
    onState: (state) => overrides.states?.push(state),
    setIntervalFn: (callback, ms) => {
      tick = callback;
      intervalMs = ms;
      return { unref: () => undefined };
    },
    clearIntervalFn: (timer) => {
      clearedWith.push(timer);
    },
  });
  return { updater, log: fakeLog, tick: () => tick(), intervalMs, clearedWith, stop: handle.stop, checkNow: handle.checkNow, state: handle.state, states: overrides.states ?? [] };
}

/** Lets the fire-and-forget check and event handlers settle. */
async function flush(): Promise<void> {
  for (let i = 0; i < 5; i += 1) await Promise.resolve();
}

describe('allowsPrerelease', () => {
  it('is true only for -rc. builds, the channel the release job publishes', () => {
    expect(allowsPrerelease('0.2.0-rc.1')).toBe(true);
    expect(allowsPrerelease('0.2.0-rc.10')).toBe(true);
    expect(allowsPrerelease('1.0.0-rc.0')).toBe(true);
  });

  it('is false for stable and for every other prerelease shape', () => {
    expect(allowsPrerelease('0.2.0')).toBe(false);
    expect(allowsPrerelease('1.0.0')).toBe(false);
    expect(allowsPrerelease('0.2.0-rc')).toBe(false);
    expect(allowsPrerelease('0.2.0-beta.1')).toBe(false);
    expect(allowsPrerelease('0.2.0-alpha.2')).toBe(false);
    expect(allowsPrerelease('0.2.0-rc1')).toBe(false);
  });
});

describe('startAutoUpdate scheduling', () => {
  it('checks on launch, then every 6 h, and never overlaps a check in flight', async () => {
    const harness = start();
    await flush();
    expect(harness.updater.checkCalls).toBe(1);

    // A check that never settles: ticks and a manual check must not start another.
    let release: (value: CheckForUpdatesResult | null) => void = () => undefined;
    harness.updater.checkImpl = () =>
      new Promise<CheckForUpdatesResult | null>((resolve) => {
        release = resolve;
      });
    const pending = harness.checkNow();
    expect(harness.updater.checkCalls).toBe(2);
    harness.tick();
    expect(await harness.checkNow()).toBe(false);
    expect(harness.updater.checkCalls).toBe(2);

    // Once it settles, the next tick checks again.
    release(null);
    expect(await pending).toBe(true);
    harness.updater.checkImpl = () => Promise.resolve(null);
    harness.tick();
    await flush();
    expect(harness.updater.checkCalls).toBe(3);
    harness.stop();
  });

  it('registers the 6 h interval and stop() clears it and ends all further checks', async () => {
    const harness = start();
    await flush();
    expect(harness.intervalMs).toBe(UPDATE_CHECK_INTERVAL_MS);
    expect(UPDATE_CHECK_INTERVAL_MS).toBe(6 * 60 * 60 * 1000);
    expect(harness.updater.checkCalls).toBe(1);

    harness.stop();
    expect(harness.clearedWith).toHaveLength(1);
    harness.tick();
    expect(await harness.checkNow()).toBe(false);
    await flush();
    expect(harness.updater.checkCalls).toBe(1);
  });

  it('does nothing at all when not packaged: no configure, no check, no timer', async () => {
    const harness = start({ packaged: false });
    await flush();
    expect(harness.updater.autoDownload).toBe(false);
    expect(harness.updater.autoInstallOnAppQuit).toBe(false);
    expect(harness.updater.checkCalls).toBe(0);
    expect(harness.intervalMs).toBeNull();
    expect(await harness.checkNow()).toBe(false);
    expect(harness.updater.checkCalls).toBe(0);
    expect(harness.log.find('autoupdate.skipped')?.fields?.reason).toBe('not-packaged');
  });
});

describe('startAutoUpdate configuration', () => {
  it('sets autoDownload, arms install-on-quit only for a signed build, and allowPrerelease only for an -rc. build', () => {
    const stable = start({ version: '0.2.0' });
    expect(stable.updater.autoDownload).toBe(true);
    // Unsigned is the default: install-on-quit stays disarmed until the dialog confirms.
    expect(stable.updater.autoInstallOnAppQuit).toBe(false);
    expect(stable.updater.allowPrerelease).toBe(false);
    stable.stop();

    const signed = start({ version: '0.2.0', unsignedBuild: false });
    expect(signed.updater.autoInstallOnAppQuit).toBe(true);
    signed.stop();

    const rc = start({ version: '0.2.0-rc.1' });
    expect(rc.updater.allowPrerelease).toBe(true);
    rc.stop();
  });

  it('logs the resolved feed URL when a check starts and when an update is available', async () => {
    const harness = start();
    await flush();
    harness.updater.emitChecking();
    harness.updater.emitAvailable({ version: '0.3.0' });

    const checking = harness.log.find('autoupdate.checking');
    expect(checking?.fields?.feedUrl).toBe(harness.updater.feedUrl);
    // Scheme-less on purpose: it is the form that survives the real logger's path redaction.
    expect(checking?.fields?.feedPath).toBe(
      'github.com/ToguDV/BerryDisco/releases/download/v0.2.0/latest-linux.yml',
    );
    const available = harness.log.find('autoupdate.available');
    expect(available?.fields?.feedUrl).toBe(harness.updater.feedUrl);
    expect(available?.fields?.version).toBe('0.3.0');
    harness.stop();
  });

  it('the feed path survives the real desktop logger redaction intact', async () => {
    const lines: string[] = [];
    const realLogger = createLogger({ level: 'debug', sink: (line) => lines.push(line) });
    const harness = start({ log: realLogger });
    await flush();
    harness.updater.emitChecking();
    const checking = lines
      .map((line) => JSON.parse(line) as LogFields)
      .find((record) => record.msg === 'autoupdate.checking');
    expect(checking?.feedPath).toBe(
      'github.com/ToguDV/BerryDisco/releases/download/v0.2.0/latest-linux.yml',
    );
    harness.stop();
  });

  it('logs a failed check and an updater error instead of throwing', async () => {
    const harness = start();
    await flush();
    harness.updater.checkImpl = () => Promise.reject(new Error('network down'));
    expect(await harness.checkNow()).toBe(false);
    expect(harness.log.find('autoupdate.check.failed')?.level).toBe('error');

    harness.updater.emitError(new Error('feed gone'));
    expect(harness.log.find('autoupdate.error')?.level).toBe('error');
    harness.stop();
  });

  it('observes the auto-download rejection, so a failed download cannot stop main', async () => {
    const harness = start();
    await flush();

    const unhandled: unknown[] = [];
    const record = (reason: unknown): void => {
      unhandled.push(reason);
    };
    process.on('unhandledRejection', record);
    try {
      // `autoDownload: true` makes the check resolve while the download is in flight. This is the
      // promise electron-updater returns (and also reports through `error` when it rejects); if
      // nobody observes it, Node's default mode terminates the main process.
      const failedDownload = Promise.reject(new Error('asset 404'));
      harness.updater.checkImpl = () => Promise.resolve({ downloadPromise: failedDownload });
      expect(await harness.checkNow()).toBe(true);
      // Give Node a macrotask to report any rejection nobody observed.
      await new Promise<void>((resolve) => setImmediate(resolve));
    } finally {
      process.off('unhandledRejection', record);
    }

    expect(unhandled).toEqual([]);
    harness.stop();
  });
});

describe('startAutoUpdate install policy', () => {
  it('an unsigned build installs only after the dialog confirms, and never arms the quit path', async () => {
    let answer: (value: boolean) => void = () => undefined;
    const confirm = vi.fn<(info: UpdateLike) => Promise<boolean>>(
      () =>
        new Promise<boolean>((resolve) => {
          answer = resolve;
        }),
    );
    const harness = start({ unsignedBuild: true, confirmUnsignedInstall: confirm });
    await flush();

    harness.updater.emitDownloaded({ version: '0.3.0' });
    await flush();

    expect(confirm).toHaveBeenCalledWith({ version: '0.3.0' });
    // The window the dialog exists to close: while the answer is pending, a quit (closing the
    // window, Cmd+Q, a crash-restart) must not install the build silently.
    expect(harness.updater.autoInstallOnAppQuit).toBe(false);
    expect(harness.updater.quitAndInstallCalls).toBe(0);

    answer(true);
    await flush();

    // The confirmed path installs explicitly; it does not depend on the quit flag.
    expect(harness.updater.quitAndInstallCalls).toBe(1);
    // It stays disarmed after an explicit install: `quitAndInstall()` is the install, and the
    // flag must not re-arm the silent quit path for the rest of the session.
    expect(harness.updater.autoInstallOnAppQuit).toBe(false);
    harness.stop();
  });

  it('disarms install-on-quit before the dialog is answered, so a quit cannot install it', async () => {
    let answer: (confirmed: boolean) => void = () => undefined;
    const confirm = vi.fn<(info: UpdateLike) => Promise<boolean>>(
      () =>
        new Promise<boolean>((resolve) => {
          answer = resolve;
        }),
    );
    const harness = start({ unsignedBuild: true, confirmUnsignedInstall: confirm });
    await flush();
    // Stronger than a mere disarm at download time: an unsigned build never arms the flag at all.
    expect(harness.updater.autoInstallOnAppQuit).toBe(false);

    harness.updater.emitDownloaded({ version: '0.3.0' });
    // Listeners run synchronously. This is the exact point where electron-updater's
    // `addQuitHandler()` reads the flag (BaseUpdater.executeDownload: dispatch, then add), with
    // the dialog still pending; it must already be off (never armed, and disarmed synchronously
    // before the first `await`) or closing the app installs.
    expect(confirm).toHaveBeenCalledTimes(1);
    expect(harness.updater.autoInstallOnAppQuit).toBe(false);

    answer(true);
    await flush();
    expect(harness.updater.quitAndInstallCalls).toBe(1);
    harness.stop();
  });

  it('a quit while the dialog is open never installs, even if the dialog is later confirmed', async () => {
    let answer: (confirmed: boolean) => void = () => undefined;
    const confirm = vi.fn<(info: UpdateLike) => Promise<boolean>>(
      () =>
        new Promise<boolean>((resolve) => {
          answer = resolve;
        }),
    );
    const harness = start({ unsignedBuild: true, confirmUnsignedInstall: confirm });
    await flush();

    harness.updater.emitDownloaded({ version: '0.3.0' });
    expect(harness.updater.autoInstallOnAppQuit).toBe(false);

    // The quit sequence starts while the dialog is still on screen (`before-quit` → stop()).
    harness.stop();
    answer(true);
    await flush();

    expect(harness.updater.quitAndInstallCalls).toBe(0);
    expect(harness.updater.autoInstallOnAppQuit).toBe(false);
    expect(harness.log.find('autoupdate.install.deferred')?.fields?.reason).toBe('stopped');
  });

  it('a download that finishes after stop() opens no dialog and installs nothing', async () => {
    const confirm = vi.fn<(info: UpdateLike) => Promise<boolean>>(async () => true);
    const harness = start({ unsignedBuild: true, confirmUnsignedInstall: confirm });
    await flush();

    harness.stop();
    harness.updater.emitDownloaded({ version: '0.3.0' });
    await flush();

    expect(confirm).not.toHaveBeenCalled();
    expect(harness.updater.quitAndInstallCalls).toBe(0);
    expect(harness.updater.autoInstallOnAppQuit).toBe(false);
    expect(harness.log.find('autoupdate.install.skipped')?.fields?.reason).toBe('stopped');
  });

  it('declining the dialog also disables install-on-quit, so the update is not installed silently', async () => {
    const harness = start({ unsignedBuild: true, confirmUnsignedInstall: async () => false });
    await flush();

    harness.updater.emitDownloaded({ version: '0.3.0' });
    await flush();

    expect(harness.updater.quitAndInstallCalls).toBe(0);
    expect(harness.updater.autoInstallOnAppQuit).toBe(false);
    expect(harness.log.find('autoupdate.install.deferred')).toBeDefined();
    harness.stop();
  });

  it('with no dialog wired, an unsigned build declines by default (the pre-signing default)', async () => {
    const harness = start();
    await flush();

    harness.updater.emitDownloaded({ version: '0.3.0' });
    await flush();

    expect(harness.updater.quitAndInstallCalls).toBe(0);
    expect(harness.updater.autoInstallOnAppQuit).toBe(false);
    harness.stop();
  });

  it('unsigned is the default when unsignedBuild is not passed', async () => {
    const confirm = vi.fn<(info: UpdateLike) => Promise<boolean>>(async () => true);
    const harness = start({ confirmUnsignedInstall: confirm });
    await flush();

    harness.updater.emitDownloaded({ version: '0.3.0' });
    await flush();

    expect(confirm).toHaveBeenCalledTimes(1);
    expect(harness.updater.quitAndInstallCalls).toBe(1);
    harness.stop();
  });

  it('a signed build asks nothing: install-on-quit stays armed and no dialog is shown', async () => {
    const confirm = vi.fn<(info: UpdateLike) => Promise<boolean>>(async () => false);
    const harness = start({ unsignedBuild: false, confirmUnsignedInstall: confirm });
    await flush();

    harness.updater.emitDownloaded({ version: '0.3.0' });
    await flush();

    expect(confirm).not.toHaveBeenCalled();
    expect(harness.updater.quitAndInstallCalls).toBe(0);
    expect(harness.updater.autoInstallOnAppQuit).toBe(true);
    harness.stop();
  });

  it('a dialog that throws declines and disarms install-on-quit', async () => {
    const harness = start({
      unsignedBuild: true,
      confirmUnsignedInstall: async () => {
        throw new Error('window gone');
      },
    });
    await flush();

    harness.updater.emitDownloaded({ version: '0.3.0' });
    await flush();

    expect(harness.updater.quitAndInstallCalls).toBe(0);
    expect(harness.updater.autoInstallOnAppQuit).toBe(false);
    expect(harness.log.find('autoupdate.install.failed')?.level).toBe('error');
    harness.stop();
  });
});

describe('renderer-visible state (Settings → Updates)', () => {
  it('reports off without claiming a version when unpackaged', async () => {
    const states: Array<{ status: string; version: string | null }> = [];
    const harness = start({ packaged: false, states });
    await flush();
    expect(harness.state()).toEqual({ status: 'off', version: null });
    expect(harness.updater.checkCalls).toBe(0);
    harness.stop();
  });

  it('emits checking → available → downloaded with the found version', async () => {
    const states: Array<{ status: string; version: string | null }> = [];
    const harness = start({ states, confirmUnsignedInstall: async () => false });
    await flush();
    harness.updater.emitAvailable({ version: '0.3.0' });
    harness.updater.emitDownloaded({ version: '0.3.0' });
    await flush();
    expect(states).toContainEqual({ status: 'checking', version: null });
    expect(states).toContainEqual({ status: 'available', version: '0.3.0' });
    expect(harness.state()).toEqual({ status: 'downloaded', version: '0.3.0' });
    harness.stop();
  });

  it('emits error when the check fails and idle when the feed has nothing newer', async () => {
    const states: Array<{ status: string; version: string | null }> = [];
    const harness = start({ states });
    await flush();
    harness.updater.checkImpl = () => Promise.reject(new Error('offline'));
    await harness.checkNow();
    expect(harness.state().status).toBe('error');

    harness.updater.emitNotAvailable({ version: '0.2.0' });
    expect(harness.state()).toEqual({ status: 'idle', version: '0.2.0' });
    harness.stop();
  });
});
