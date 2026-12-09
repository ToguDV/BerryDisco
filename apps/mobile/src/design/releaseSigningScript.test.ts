import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

/**
 * Release signing of the generated Android project (`scripts/apply-release-signing.mjs`).
 *
 * `expo prebuild` generates `android/app/build.gradle` with only a `debug` signing config and
 * points the release build type at it, so a release APK built from a fresh prebuild is
 * debug-signed no matter what `android/key.properties` says — the template never reads it.
 * The patch script rewires the release signing config to that file (CI reconstructs it from
 * the `ANDROID_KEYSTORE_*` secrets, CI_CD.md §9) and falls back to debug signing when it is
 * absent. These cases fail without the fix: the debug build type is left alone, a reshaped
 * template fails loudly instead of shipping a debug-signed APK, and a second run is a no-op.
 *
 * The script is driven as a child process rather than imported, for the same reason as
 * `manifestScript.test.ts`: an `.mjs` under `scripts/` is not transformable by this preset.
 */
const script = join(__dirname, '../../scripts/apply-release-signing.mjs');
const fixture = join(__dirname, '../../scripts/__fixtures__/build.gradle');

type Run = { status: number; stdout: string; stderr: string };

const run = (args: string[]): Run => {
  try {
    const stdout = execFileSync(process.execPath, [script, ...args], {
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    return { status: 0, stdout, stderr: '' };
  } catch (error) {
    const failure = error as { status?: number; stdout?: string; stderr?: string };
    return { status: failure.status ?? 1, stdout: failure.stdout ?? '', stderr: failure.stderr ?? '' };
  }
};

let workspace = '';
let counter = 0;
const writeBuildGradle = (source: string): string => {
  counter += 1;
  const dir = join(workspace, `case-${counter}`);
  mkdirSync(dir, { recursive: true });
  const file = join(dir, 'build.gradle');
  writeFileSync(file, source);
  return file;
};

const template = () => readFileSync(fixture, 'utf8');

beforeAll(() => {
  workspace = mkdtempSync(join(tmpdir(), 'berrydisco-signing-'));
});

afterAll(() => {
  if (workspace) rmSync(workspace, { recursive: true, force: true });
});

describe('release signing patch (apply-release-signing.mjs)', () => {
  it('wires the release signing config to android/key.properties and leaves debug alone', () => {
    const file = writeBuildGradle(template());
    const result = run(['--path', file]);
    expect(result.stderr).toBe('');
    expect(result.status).toBe(0);
    expect(result.stdout).toContain('release signing wired to android/key.properties');

    const patched = readFileSync(file, 'utf8');
    expect(patched).toContain('def keystorePropertiesFile = rootProject.file("key.properties")');
    expect(patched).toContain("storeFile file(keystoreProperties['storeFile'])");
    expect(patched).toContain("storePassword keystoreProperties['storePassword']");
    expect(patched).toContain("keyAlias keystoreProperties['keyAlias']");
    expect(patched).toContain("keyPassword keystoreProperties['keyPassword']");
    expect(patched).toContain(
      'signingConfig keystorePropertiesFile.exists() ? signingConfigs.release : signingConfigs.debug',
    );
    // The debug build type keeps the template's unconditional debug signing.
    expect(patched).toContain('        debug {\n            signingConfig signingConfigs.debug\n        }');
  });

  it('is a no-op when run twice', () => {
    const file = writeBuildGradle(template());
    expect(run(['--path', file]).status).toBe(0);
    const once = readFileSync(file, 'utf8');

    const second = run(['--path', file]);
    expect(second.status).toBe(0);
    expect(second.stdout).toContain('already applied');
    expect(readFileSync(file, 'utf8')).toBe(once);
  });

  it('fails loudly when the template moves an anchor instead of shipping unsigned-by-accident', () => {
    const reshaped = template().replace('    signingConfigs {\n        debug {', '    signingConfigs {\n        debugStore {');
    const file = writeBuildGradle(reshaped);
    const result = run(['--path', file]);
    expect(result.status).toBe(1);
    expect(result.stderr).toContain('release signing config');
    expect(result.stderr).toContain('expected exactly one occurrence');
    // The file is untouched on failure.
    expect(readFileSync(file, 'utf8')).toBe(reshaped);
  });

  it('fails on a missing build.gradle and names the prebuild that produces it', () => {
    const result = run(['--path', join(workspace, 'nope', 'build.gradle')]);
    expect(result.status).toBe(1);
    expect(result.stderr).toContain('expo prebuild --platform android');
  });

  it('rejects an unknown argument instead of silently ignoring it', () => {
    const result = run(['--pat', fixture]);
    expect(result.status).toBe(1);
    expect(result.stderr).toContain('Unknown argument: --pat');
  });
});
