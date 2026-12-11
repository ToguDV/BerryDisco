/* global module, require */
/**
 * The one definition of the packaged-app launch contract, shared by the
 * Playwright harness (`app.ts`/`env.ts`) and `scripts/smoke-desktop-package.mjs`.
 *
 * Plain CommonJS JavaScript, deliberately: the harness is loaded as CommonJS by
 * Playwright, and the smoke script is an `.mjs` that imports this default export.
 * A TypeScript module would need a loader in the script; a copy would drift
 * (TESTING §7.4 advertises "the same harness seams"). Types live in `packaging.d.ts`.
 *
 * The seams themselves (see `apps/desktop/src/main/index.ts`): `BERRYDISCO_USER_DATA_DIR`
 * gives each launch a throwaway profile, `BERRYDISCO_E2E_WINDOW=hidden` keeps the
 * window unmapped (ADR-0020), and `BERRYDISCO_AUTO_UPDATE=off` keeps the packaged
 * binary off the update feed (ADR-0022).
 */
// eslint-disable-next-line @typescript-eslint/no-require-imports -- deliberate CommonJS: the Playwright harness loads these files as CommonJS and the `.mjs` smoke imports this default export.
const { join } = require('node:path');

/**
 * electron-builder's `appOutDir` under `release/`, by platform and arch:
 * app-builder-lib builds `${platformKey}${archSuffix}` and appends `-unpacked`
 * only for non-Mac platforms, so macOS is `mac`/`mac-arm64` (never
 * `mac-unpacked`) while Windows/Linux carry the suffix (`win-arm64-unpacked`,
 * `linux-arm64-unpacked` for a non-x64 arch).
 */
function unpackedLayout(releaseDir, platform, arch) {
  const arm64 = arch === 'arm64';
  switch (platform) {
    case 'darwin':
      return {
        dir: join(releaseDir, arm64 ? 'mac-arm64' : 'mac'),
        binary: join('BerryDisco.app', 'Contents', 'MacOS', 'berrydisco'),
        asar: join('BerryDisco.app', 'Contents', 'Resources', 'app.asar'),
      };
    case 'win32':
      return {
        dir: join(releaseDir, arm64 ? 'win-arm64-unpacked' : 'win-unpacked'),
        binary: 'berrydisco.exe',
        asar: join('resources', 'app.asar'),
      };
    default:
      return {
        dir: join(releaseDir, arm64 ? 'linux-arm64-unpacked' : 'linux-unpacked'),
        binary: 'berrydisco',
        asar: join('resources', 'app.asar'),
      };
  }
}

/** Absolute path of the unpacked binary for this platform/arch under `<repoRoot>/apps/desktop/release`. */
function packagedBinaryPath(repoRoot, platform, arch) {
  const layout = unpackedLayout(join(repoRoot, 'apps', 'desktop', 'release'), platform, arch);
  return join(layout.dir, layout.binary);
}

/** Env for a packaged launch: throwaway profile, hidden window, update feed off. */
function packagedLaunchEnv(userDataDir, windowMode, baseEnv) {
  return {
    ...baseEnv,
    TZ: 'UTC',
    BERRYDISCO_USER_DATA_DIR: userDataDir,
    BERRYDISCO_E2E_WINDOW: windowMode,
    BERRYDISCO_AUTO_UPDATE: 'off',
  };
}

/**
 * `--no-sandbox` only when the caller opted in via `E2E_ELECTRON_NO_SANDBOX=1` (CI runners).
 *
 * `--mute-audio` is always on: the play and seek journeys decode a real fixture, and the suite
 * must not be heard on the machine running it (AGENTS.md section 8). It mutes the output sink,
 * not the media element, so `currentTime` and the `play`/`timeupdate`/`ended` events the
 * assertions wait on keep firing.
 */
function electronLaunchArgs(env) {
  return [...(env.E2E_ELECTRON_NO_SANDBOX === '1' ? ['--no-sandbox'] : []), '--mute-audio'];
}

module.exports = { unpackedLayout, packagedBinaryPath, packagedLaunchEnv, electronLaunchArgs };
