#!/usr/bin/env node
/**
 * Desktop packaging smoke + cold-start measurement (`pnpm smoke:desktop`).
 *
 * Why this exists (docs/qa/TESTING.md §7.4–7.5): the sixteen Playwright journeys are the
 * packaging smoke in practice, but nothing asserts the packaged artefact's own layout —
 * that the asar carries the main, preload and renderer entries the main process loads, and
 * that the metadata electron-builder embeds carries the version in `apps/desktop/package.json`
 * (`app.getVersion()` reads it, and the update feed names it). This script is that assertion,
 * plus a launch of the unpacked binary, plus (with `--cold-start`) the cold-start timing
 * §6 asks for.
 *
 * Where it runs: anywhere the unpackaged binary can open a display connection — a
 * workstation, or `xvfb-run -a pnpm smoke:desktop` on a headless host. It is deliberately
 * NOT part of `pnpm verify`: packaging takes minutes and a display is required even though
 * no window is ever mapped (`BERRYDISCO_E2E_WINDOW=hidden` is forced below, ADR-0020).
 * The `desktop-package` CI job (§8 of CI_CD) remains the installer/feed gate on tags.
 *
 * Usage:
 *   pnpm smoke:desktop                                  # build (--dir), assert layout, launch
 *   pnpm smoke:desktop -- --skip-build                  # reuse the last package:dir output
 *   pnpm smoke:desktop -- --skip-build --cold-start=5   # + measure cold start 5 times
 */
import { spawn, spawnSync } from 'node:child_process';
import { accessSync, constants, closeSync, existsSync, mkdtempSync, openSync, readFileSync, readSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
// The packaged-launch contract (appOutDir per platform/arch, env seams, `--no-sandbox`
// opt-in) lives once in `apps/desktop/e2e/support/packaging.js`, shared with the
// Playwright harness (`app.ts`/`env.ts`) so the smoke and the journeys cannot drift
// into testing different launch contracts. Only Linux/x64 has been exercised.
import packaging from '../apps/desktop/e2e/support/packaging.js';

const { unpackedLayout, packagedLaunchEnv, electronLaunchArgs } = packaging;

const REPO_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const DESKTOP_DIR = join(REPO_ROOT, 'apps/desktop');
const RELEASE_DIR = join(DESKTOP_DIR, 'release');

// ---------------------------------------------------------------------------
// Arguments
// ---------------------------------------------------------------------------

function parseArgs(argv) {
  const options = { skipBuild: false, coldStartRuns: 0, holdMs: 5_000 };
  for (let index = 0; index < argv.length; index += 1) {
    const arg = argv[index];
    // `pnpm smoke:desktop -- --skip-build` forwards the `--` itself; drop it.
    if (arg === '--') continue;
    if (arg === '--skip-build') options.skipBuild = true;
    else if (arg === '--cold-start') options.coldStartRuns = Number(argv[++index] ?? 5);
    else if (arg.startsWith('--cold-start=')) options.coldStartRuns = Number(arg.slice('--cold-start='.length));
    else if (arg === '--hold-ms') options.holdMs = Number(argv[++index] ?? 5_000);
    else if (arg.startsWith('--hold-ms=')) options.holdMs = Number(arg.slice('--hold-ms='.length));
    else throw new Error(`unknown argument: ${arg} (see the header of this script)`);
  }
  if (!Number.isInteger(options.coldStartRuns) || options.coldStartRuns < 0) {
    throw new Error('--cold-start needs a non-negative integer run count');
  }
  if (!Number.isFinite(options.holdMs) || options.holdMs < 0) {
    throw new Error('--hold-ms needs a non-negative number of milliseconds');
  }
  return options;
}

// ---------------------------------------------------------------------------
// Artefact layout
// ---------------------------------------------------------------------------

const layoutFor = () => unpackedLayout(RELEASE_DIR, process.platform, process.arch);

/**
 * Minimal asar reader (header only, plus one file's bytes). The format, as written by
 * electron-builder 26.x: bytes 0–3 are the pickle size (4), bytes 4–7 the header pickle
 * size, bytes 12–15 the JSON string length, the JSON header starts at byte 16, and file
 * data begins at `8 + headerPickleSize` with per-file offsets relative to that point.
 * Kept dependency-free: `@electron/asar` is only a transitive dependency of
 * electron-builder, so importing it here would rest on pnpm hoisting luck.
 */
function readAsar(asarPath) {
  const fd = openSync(asarPath, 'r');
  const preamble = Buffer.alloc(16);
  readSync(fd, preamble, 0, 16, 0);
  const headerPickleSize = preamble.readUInt32LE(4);
  const jsonLength = preamble.readUInt32LE(12);
  const jsonBuffer = Buffer.alloc(jsonLength);
  readSync(fd, jsonBuffer, 0, jsonLength, 16);
  const header = JSON.parse(jsonBuffer.toString('utf8'));
  const dataStart = 8 + headerPickleSize;
  const entry = (path) => {
    let files = header.files;
    let node = null;
    for (const part of path.split('/')) {
      node = files?.[part];
      if (!node) return null;
      files = node.files;
    }
    return node;
  };
  const readEntry = (path) => {
    const found = entry(path);
    if (!found || found.files || found.unpacked) return null;
    const buffer = Buffer.alloc(Number(found.size));
    readSync(fd, buffer, 0, buffer.length, dataStart + Number(found.offset));
    return buffer;
  };
  return { header, entry, readEntry, close: () => closeSync(fd) };
}

/** Every leaf path under a header subtree, e.g. all files of `out/renderer`. */
function leafPaths(node, prefix = '') {
  if (!node?.files) return prefix ? [prefix] : [];
  return Object.entries(node.files).flatMap(([name, child]) =>
    leafPaths(child, prefix ? `${prefix}/${name}` : name),
  );
}

function assertLayout() {
  const failures = [];
  const check = (ok, label, detail = '') => {
    console.log(`${ok ? '  ok  ' : ' FAIL '} ${label}${detail ? ` — ${detail}` : ''}`);
    if (!ok) failures.push(label);
  };

  const layout = layoutFor();
  const binaryPath = join(layout.dir, layout.binary);
  const asarPath = join(layout.dir, layout.asar);
  check(existsSync(binaryPath), `unpacked binary exists (${binaryPath})`);
  if (existsSync(binaryPath)) {
    let executable = true;
    try {
      accessSync(binaryPath, constants.X_OK);
    } catch {
      executable = false;
    }
    check(executable, 'unpacked binary is executable');
  }
  check(existsSync(asarPath), `resources/app.asar exists (${asarPath})`);
  if (failures.length > 0) return failures;

  const asar = readAsar(asarPath);
  const { entry, readEntry } = asar;
  const required = [
    'out/main/index.js', // package.json "main"; loaded by Electron itself
    'out/preload/index.js', // join(__dirname, '../preload/index.js') in main/index.ts
    'out/renderer/index.html', // serveRenderer(join(__dirname, '../renderer')) in main/index.ts
  ];
  for (const path of required) {
    const found = entry(path);
    check(Boolean(found) && !found.files && Number(found.size) > 0, `asar carries ${path}`, found ? `${found.size} B` : 'absent');
  }
  const rendererFiles = leafPaths(entry('out/renderer')?.files ? { files: entry('out/renderer').files } : null, 'out/renderer');
  check(
    rendererFiles.some((path) => path.endsWith('.js')),
    'asar renderer carries a JS bundle',
    rendererFiles.join(', ') || 'no renderer files',
  );

  const packagedBuffer = readEntry('package.json');
  check(Boolean(packagedBuffer), 'asar carries package.json');
  if (packagedBuffer) {
    const packaged = JSON.parse(packagedBuffer.toString('utf8'));
    const source = JSON.parse(readFileSync(join(DESKTOP_DIR, 'package.json'), 'utf8'));
    check(
      packaged.version === source.version,
      'packaged version equals apps/desktop/package.json version',
      `packaged ${packaged.version} vs source ${source.version}`,
    );
    check(
      packaged.main === 'out/main/index.js',
      'packaged "main" entry is out/main/index.js',
      `packaged main: ${packaged.main}`,
    );
  }
  asar.close();
  return failures;
}

// ---------------------------------------------------------------------------
// Launch smoke (direct spawn)
// ---------------------------------------------------------------------------

/**
 * Output substrings that mean the main process failed, as opposed to host noise (the
 * `MESA-LOADER` line this host's Chromium prints is typical noise and must not fail a run).
 * `desktop.boot.failed` is the structured log the boot catch in main/index.ts writes;
 * the rest are Node/Electron spellings of an uncaught failure.
 */
const ERROR_PATTERNS = [
  'desktop.boot.failed',
  // Main-frame load failure / renderer gone, logged by the webContents hooks in
  // main/index.ts. A renderer bundle that throws on mount writes nothing here;
  // that failure is only caught by the Playwright journeys (TESTING §7.4).
  'desktop.renderer.failed',
  'Uncaught',
  'UnhandledPromiseRejection',
  'Unhandled Rejection',
  'FATAL:',
  'Segmentation fault',
];

function smokeEnv(userDataDir) {
  // Forced `hidden` window mode, never taken from the caller's environment: no window is
  // ever mapped (ADR-0020, AGENTS.md §8). A display is still required — Chromium connects
  // to it even for an unmapped window — hence the DISPLAY check in main(). The seam set
  // itself is `packagedLaunchEnv` in the shared harness module (see the import above).
  return packagedLaunchEnv(userDataDir, 'hidden', process.env);
}

function sleep(ms) {
  return new Promise((done) => setTimeout(done, ms));
}

async function waitForExit(child, timeoutMs) {
  if (child.exitCode !== null || child.signalCode !== null) return true;
  return Promise.race([
    new Promise((done) => child.once('exit', () => done(true))),
    sleep(timeoutMs).then(() => false),
  ]);
}

async function launchSmoke(binaryPath, holdMs) {
  const userDataDir = mkdtempSync(join(tmpdir(), 'berrydisco-smoke-profile-'));
  const chunks = [];
  // Detached so the whole Electron process group (GPU/renderer helpers) can be signalled.
  const child = spawn(binaryPath, [], {
    env: smokeEnv(userDataDir),
    detached: true,
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  const capture = (chunk) => chunks.push(chunk.toString('utf8'));
  child.stdout.on('data', capture);
  child.stderr.on('data', capture);
  const startedAt = performance.now();
  let readyMs = null;
  // The structured `desktop.ready` line is written once at the end of bootstrap
  // (main/index.ts); its arrival is the direct-spawn launch evidence.
  const readyTimer = setInterval(() => {
    if (readyMs === null && chunks.join('').includes('desktop.ready')) {
      readyMs = performance.now() - startedAt;
    }
  }, 25);

  try {
    const exitedEarly = await waitForExit(child, holdMs);
    const output = chunks.join('');
    const errorPattern = ERROR_PATTERNS.find((pattern) => output.includes(pattern));
    if (exitedEarly) {
      return {
        ok: false,
        detail: `process exited after ${Math.round(performance.now() - startedAt)} ms (code ${child.exitCode}, signal ${child.signalCode}) before the ${holdMs} ms hold elapsed\n${output.slice(-2_000)}`,
      };
    }
    if (errorPattern) {
      return { ok: false, detail: `error pattern "${errorPattern}" in process output\n${output.slice(-2_000)}` };
    }
    if (readyMs === null) {
      return { ok: false, detail: `no desktop.ready line within the ${holdMs} ms hold\n${output.slice(-2_000)}` };
    }
    // ADR-0020, enforced rather than assumed: `desktop.ready` carries `windowVisible`
    // (main/index.ts), so if the `hidden` seam is renamed or read differently and a
    // window gets mapped, this run fails instead of passing silently on a desktop.
    if (output.includes('"windowVisible":true')) {
      return { ok: false, detail: `window was mapped under BERRYDISCO_E2E_WINDOW=hidden (desktop.ready windowVisible:true)\n${output.slice(-2_000)}` };
    }
    // The renderer must have finished loading: `desktop.ready` proves main booted,
    // `desktop.renderer.ready` (did-finish-load in main/index.ts) proves the load
    // completed. A mount-time script throw can still pass both — journeys catch that.
    if (!output.includes('desktop.renderer.ready')) {
      return { ok: false, detail: `no desktop.renderer.ready line within the ${holdMs} ms hold (renderer load did not finish)\n${output.slice(-2_000)}` };
    }
    console.log(`  ok   stayed alive for the ${holdMs} ms hold; desktop.ready at ${Math.round(readyMs)} ms`);
    return { ok: true };
  } finally {
    clearInterval(readyTimer);
    if (child.exitCode === null && child.signalCode === null && child.pid) {
      try {
        process.kill(-child.pid, 'SIGTERM');
      } catch {
        child.kill('SIGTERM');
      }
      if (!(await waitForExit(child, 10_000)) && child.pid) {
        try {
          process.kill(-child.pid, 'SIGKILL');
        } catch {
          child.kill('SIGKILL');
        }
        await waitForExit(child, 5_000);
      }
    }
    rmSync(userDataDir, { recursive: true, force: true });
  }
}

// ---------------------------------------------------------------------------
// Cold start (Playwright _electron, the harness of apps/desktop/e2e/support/app.ts)
// ---------------------------------------------------------------------------

function median(samples) {
  const sorted = [...samples].sort((a, b) => a - b);
  const middle = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 0 ? (sorted[middle - 1] + sorted[middle]) / 2 : sorted[middle];
}

async function measureColdStart(binaryPath, runs) {
  // Dynamic import: only this mode needs Playwright; the layout/launch smoke must not
  // depend on a browser download having happened.
  const { _electron } = await import('@playwright/test');
  const samples = [];
  for (let run = 1; run <= runs; run += 1) {
    const userDataDir = mkdtempSync(join(tmpdir(), 'berrydisco-coldstart-profile-'));
    let app = null;
    try {
      const startedAt = performance.now();
      app = await _electron.launch({
        executablePath: binaryPath,
        env: smokeEnv(userDataDir),
        args: electronLaunchArgs(process.env),
        timeout: 60_000,
      });
      const page = await app.firstWindow();
      await page.waitForLoadState('domcontentloaded');
      const domMs = performance.now() - startedAt;
      // The hidden window is never composited (ADR-0020), so first paint is not
      // observable here; the endpoint is `domcontentloaded` plus the first harness
      // IPC: this harness's first successful `window.berry.session.get()`. That is a
      // conservative proxy, not the app's real first IPC — the renderer already calls
      // the same bridge at mount (`lib/session.ts`) and module scripts run before
      // `domcontentloaded`, plus Playwright's `_electron.launch` adds its own
      // instrumentation (`--inspect` / remote debugging and injected helpers). Polled
      // every 5 ms, so the value is quantised to that tick plus one evaluate round
      // trip; read the median, not the last digit of a run.
      let ipcMs = null;
      const deadline = performance.now() + 30_000;
      while (performance.now() < deadline) {
        try {
          const state = await page.evaluate(() => window.berry.session.get());
          if (state && typeof state === 'object') {
            ipcMs = performance.now() - startedAt;
            break;
          }
        } catch {
          // Bridge not exposed yet; retry until the deadline.
        }
        await sleep(5);
      }
      if (ipcMs === null) throw new Error('first harness IPC (window.berry.session.get) never answered');
      const shown = await app.evaluate(({ BrowserWindow }) =>
        BrowserWindow.getAllWindows().filter((candidate) => candidate.isVisible()).length,
      );
      if (shown > 0) throw new Error('a window is visible: BERRYDISCO_E2E_WINDOW=hidden was not honoured');
      samples.push({ domMs, ipcMs });
      console.log(
        `  run ${run}/${runs}: spawn→domcontentloaded ${Math.round(domMs)} ms, spawn→first harness IPC ${Math.round(ipcMs)} ms`,
      );
    } finally {
      await app?.close().catch(() => undefined);
      rmSync(userDataDir, { recursive: true, force: true });
    }
  }
  const ipc = samples.map((sample) => sample.ipcMs);
  const dom = samples.map((sample) => sample.domMs);
  console.log(
    `  cold start (${samples.length} runs): spawn→first harness IPC median ${Math.round(median(ipc))} ms ` +
      `(min ${Math.round(Math.min(...ipc))} ms, max ${Math.round(Math.max(...ipc))} ms); ` +
      `spawn→domcontentloaded median ${Math.round(median(dom))} ms`,
  );
  console.log('  samples (ms, spawn→first harness IPC):', ipc.map((value) => Math.round(value)).join(', '));
  return samples;
}

// ---------------------------------------------------------------------------

function main() {
  return (async () => {
    const options = parseArgs(process.argv.slice(2));
    const failures = [];

    if (!process.env.DISPLAY && !process.env.WAYLAND_DISPLAY) {
      console.error(
        'FAIL  no display: the unpacked binary needs one even with the window hidden.\n' +
          '      Run on a workstation, or headless with: xvfb-run -a pnpm smoke:desktop ...',
      );
      return 1;
    }

    if (!options.skipBuild) {
      console.log('building the unpacked app (pnpm --filter @berrydisco/desktop package:dir) …');
      const build = spawnSync('pnpm', ['--filter', '@berrydisco/desktop', 'package:dir'], {
        cwd: REPO_ROOT,
        stdio: 'inherit',
      });
      if (build.status !== 0) {
        console.error(`FAIL  package:dir exited ${build.status}`);
        return 1;
      }
    }

    console.log('asserting the packaged layout …');
    failures.push(...assertLayout());
    if (failures.length > 0) {
      console.error(`smoke:desktop FAILED (${failures.length} layout assertion(s))`);
      return 1;
    }

    const layout = layoutFor();
    const binaryPath = join(layout.dir, layout.binary);
    console.log(`launching ${binaryPath} for ${options.holdMs} ms (window hidden, ADR-0020) …`);
    const launched = await launchSmoke(binaryPath, options.holdMs);
    if (!launched.ok) {
      console.error(` FAIL  launch smoke: ${launched.detail}`);
      failures.push('launch smoke');
    }

    if (options.coldStartRuns > 0) {
      console.log(`measuring cold start (${options.coldStartRuns} runs, spawn→first harness IPC) …`);
      try {
        await measureColdStart(binaryPath, options.coldStartRuns);
      } catch (error) {
        console.error(` FAIL  cold-start measurement: ${error instanceof Error ? error.message : String(error)}`);
        failures.push('cold-start measurement');
      }
    }

    if (failures.length > 0) {
      console.error(`smoke:desktop FAILED (${failures.join('; ')})`);
      return 1;
    }
    console.log('smoke:desktop ok');
    return 0;
  })();
}

process.exitCode = await main().catch((error) => {
  console.error(`smoke:desktop FAILED: ${error instanceof Error ? (error.stack ?? error.message) : String(error)}`);
  return 1;
});
