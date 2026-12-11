import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, utimesSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';

/**
 * The Android manifest gate (`scripts/check-generated-manifest.mjs`, `pnpm check:manifest`).
 *
 * The gate used to read `android/app/src/main/AndroidManifest.xml` — the *input* of AGP's
 * manifest merger, written by `expo prebuild` — and claimed to assert the merged manifest that
 * the platform receives. Library fragments (expo-audio's playback service, providers, the
 * permissions a dependency declares) only appear after `processDebugManifest`/`assembleDebug`,
 * so the old script passed on a file that never contained them, and failed nowhere when it did
 * not exist.
 *
 * These cases fail without the fix: the script now resolves Gradle's output, refuses to fall
 * back to the prebuild input, and takes an explicit `--path` for a known artefact. The checks
 * themselves are unchanged and are asserted here against `scripts/__fixtures__/merged-manifest.xml`
 * and mutated copies of it.
 *
 * The script is driven as a child process rather than imported: it is an ES module (`.mjs`) under
 * `scripts/`, and this app's Jest preset transforms `.js/.ts/.tsx` only, so `require()` of it is
 * an ESM error. Running the real CLI also covers the argument and exit-code plumbing the CI job
 * depends on.
 */
const script = join(__dirname, '../../scripts/check-generated-manifest.mjs');
const fixture = join(__dirname, '../../scripts/__fixtures__/merged-manifest.xml');
const mergedManifestPath = join('android', 'app', 'build', 'intermediates', 'merged_manifests');

type Run = { status: number; stdout: string; stderr: string };

const run = (args: string[], options: { cwd?: string; env?: Record<string, string> } = {}): Run => {
  try {
    const stdout = execFileSync(process.execPath, [script, ...args], {
      cwd: options.cwd ?? process.cwd(),
      encoding: 'utf8',
      env: { ...process.env, MANIFEST_PATH: '', ...options.env },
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
const writeManifest = (xml: string, relativeDir = ''): string => {
  counter += 1;
  const file = join(workspace, `case-${counter}`, relativeDir, 'AndroidManifest.xml');
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, xml);
  return file;
};

const mutation = () => readFileSync(fixture, 'utf8');

beforeAll(() => {
  workspace = mkdtempSync(join(tmpdir(), 'berrydisco-manifest-'));
});

afterAll(() => {
  if (workspace) rmSync(workspace, { recursive: true, force: true });
});

describe('merged Android manifest gate (SECURITY.md §4.2)', () => {
  it('accepts a merged manifest that carries every control', () => {
    const result = run(['--path', fixture]);
    expect(result.stderr).toBe('');
    expect(result.status).toBe(0);
    expect(result.stdout).toContain('cleartext denied, backups off, exact permission set');
  });

  it('reads the merged manifest from the Gradle output by default, without --path', () => {
    // A synthetic android/ tree laid out as `expo prebuild` + `processDebugManifest` leave it.
    const app = join(workspace, 'gradle-app');
    const merged = join(app, mergedManifestPath, 'debug', 'processDebugManifest');
    mkdirSync(merged, { recursive: true });
    writeFileSync(join(merged, 'AndroidManifest.xml'), readFileSync(fixture, 'utf8'));

    const result = run([], { cwd: app });
    expect(result.stderr).toBe('');
    expect(result.status).toBe(0);
    expect(result.stdout).toContain(join(mergedManifestPath, 'debug', 'processDebugManifest', 'AndroidManifest.xml'));
  });

  it('prefers the release merge over a newer debug one', () => {
    const app = join(workspace, 'gradle-app-stale');
    const debug = join(app, mergedManifestPath, 'debug');
    const release = join(app, mergedManifestPath, 'release');
    mkdirSync(debug, { recursive: true });
    mkdirSync(release, { recursive: true });
    // The debug merge is *newer* and violates a control (a debug build allows cleartext for Metro).
    // If mtime decided, the run would fail; the security controls describe the shipping build.
    writeFileSync(join(release, 'AndroidManifest.xml'), mutation());
    writeFileSync(join(debug, 'AndroidManifest.xml'), mutation().replace('usesCleartextTraffic="false"', 'usesCleartextTraffic="true"'));
    const past = new Date(Date.now() - 60_000);
    utimesSync(join(release, 'AndroidManifest.xml'), past, past);

    const result = run([], { cwd: app });
    expect(result.stderr).toBe('');
    expect(result.status).toBe(0);
    expect(result.stdout).toContain(join('merged_manifests', 'release'));
  });

  it('refuses to assert the prebuild input when there is no merged manifest', () => {
    // The old behaviour: parse android/app/src/main/AndroidManifest.xml instead. Here that file
    // exists and is wrong (cleartext allowed, no playback service), so a fallback would either
    // pass or report the wrong findings. The script must say how to produce the merged file.
    const app = join(workspace, 'gradle-app-missing');
    const input = join(app, 'android', 'app', 'src', 'main');
    mkdirSync(input, { recursive: true });
    writeFileSync(
      join(input, 'AndroidManifest.xml'),
      mutation().replace('usesCleartextTraffic="false"', 'usesCleartextTraffic="true"'),
    );

    const result = run([], { cwd: app });
    expect(result.status).toBe(1);
    expect(result.stderr).toContain('No merged Android manifest under');
    expect(result.stderr).toContain('processReleaseManifest');
    expect(result.stderr).toContain('expo prebuild --platform android');
    // Nothing was parsed, so no control violation is reported from the input file.
    expect(result.stderr).not.toContain('violations');
  });

  it('honours MANIFEST_PATH as well as --path', () => {
    expect(run([], { env: { MANIFEST_PATH: fixture } }).status).toBe(0);
    const missing = run([], { env: { MANIFEST_PATH: join(workspace, 'nope.xml') } });
    expect(missing.status).toBe(1);
    expect(missing.stderr).toContain('No manifest at');
  });

  it('rejects an unknown argument instead of silently ignoring it', () => {
    const result = run(['--pathh', fixture]);
    expect(result.status).toBe(1);
    expect(result.stderr).toContain('Unknown argument: --pathh');
  });

  it('fails when cleartext traffic is allowed (M1)', () => {
    const file = writeManifest(mutation().replace('usesCleartextTraffic="false"', 'usesCleartextTraffic="true"'));
    const result = run(['--path', file]);
    expect(result.status).toBe(1);
    expect(result.stderr).toContain('usesCleartextTraffic: expected "false", got "true"');
  });

  it('fails on a VIEW intent filter, which is a deep link (M4)', () => {
    const file = writeManifest(
      mutation().replace(
        '                <category android:name="android.intent.category.LAUNCHER" />',
        [
          '                <category android:name="android.intent.category.LAUNCHER" />',
          '            </intent-filter>',
          '            <intent-filter>',
          '                <action android:name="android.intent.action.VIEW" />',
          '                <category android:name="android.intent.category.DEFAULT" />',
          '                <category android:name="android.intent.category.BROWSABLE" />',
          '                <data android:scheme="berrydisco" />',
        ].join('\n'),
      ),
    );
    const result = run(['--path', file]);
    expect(result.status).toBe(1);
    expect(result.stderr).toContain('a VIEW intent filter is a deep link');
  });

  it('fails on a permission a module smuggled into the merged manifest (M12)', () => {
    const file = writeManifest(
      mutation().replace(
        '    <uses-permission android:name="android.permission.MODIFY_AUDIO_SETTINGS" />',
        [
          '    <uses-permission android:name="android.permission.MODIFY_AUDIO_SETTINGS" />',
          '    <uses-permission android:name="com.google.android.gms.permission.AD_ID" />',
        ].join('\n'),
      ),
    );
    const result = run(['--path', file]);
    expect(result.status).toBe(1);
    expect(result.stderr).toContain('granted permissions');
    expect(result.stderr).toContain('AD_ID');
  });

  it('fails when a blocked permission is granted anyway (M12)', () => {
    const file = writeManifest(
      mutation().replace(
        '    <uses-permission android:name="android.permission.ACCESS_NETWORK_STATE" />',
        [
          '    <uses-permission android:name="android.permission.ACCESS_NETWORK_STATE" />',
          '    <uses-permission android:name="android.permission.RECORD_AUDIO" />',
        ].join('\n'),
      ),
    );
    const result = run(['--path', file]);
    expect(result.status).toBe(1);
    expect(result.stderr).toContain('blocked permission RECORD_AUDIO is granted');
  });

  it('fails when the profile installer loses its DUMP guard (M3)', () => {
    const file = writeManifest(
      mutation().replace(
        '            android:exported="true"\n            android:permission="android.permission.DUMP" />',
        '            android:exported="true" />',
      ),
    );
    const result = run(['--path', file]);
    expect(result.status).toBe(1);
    expect(result.stderr).toContain('ProfileInstallReceiver must stay guarded by android.permission.DUMP');
  });

  it('fails on a second exported component (M3)', () => {
    const file = writeManifest(
      mutation().replace(
        '            android:exported="false"\n            android:foregroundServiceType="mediaPlayback">',
        '            android:exported="true"\n            android:foregroundServiceType="mediaPlayback">',
      ),
    );
    const result = run(['--path', file]);
    expect(result.status).toBe(1);
    expect(result.stderr).toContain('exported components');
    expect(result.stderr).toContain('AudioControlsService');
  });

  it('fails when the playback service is missing or untyped (M3)', () => {
    const missing = writeManifest(
      mutation().replace('expo.modules.audio.service.AudioControlsService', 'dev.berrydisco.mobile.Unrelated'),
    );
    expect(run(['--path', missing]).stderr).toContain('expo-audio must declare its playback service');

    const untyped = writeManifest(
      mutation().replace('android:foregroundServiceType="mediaPlayback"', 'android:foregroundServiceType="dataSync"'),
    );
    expect(run(['--path', untyped]).stderr).toContain('the playback service must be typed mediaPlayback');
  });

  it('fails when the upload foreground service is missing or mistyped (A17)', () => {
    const missing = writeManifest(
      mutation().replace('expo.modules.uploadkeepalive.UploadForegroundService', 'dev.berrydisco.mobile.Unrelated'),
    );
    expect(run(['--path', missing]).stderr).toContain('the upload keep-alive foreground service must be declared');

    const untyped = writeManifest(
      mutation().replace('android:foregroundServiceType="dataSync"', 'android:foregroundServiceType="mediaPlayback"'),
    );
    expect(run(['--path', untyped]).stderr).toContain('the upload foreground service must be typed dataSync');
  });

  it('fails when backups are allowed or the extraction rules are gone (M7)', () => {
    const backup = writeManifest(mutation().replace('android:allowBackup="false"', 'android:allowBackup="true"'));
    expect(run(['--path', backup]).stderr).toContain('allowBackup: expected "false", got "true"');

    const rules = writeManifest(mutation().replace(/\s+android:dataExtractionRules="@xml\/secure_store_backup_rules"/, ''));
    expect(run(['--path', rules]).stderr).toContain('dataExtractionRules must point at the secure-store extraction rules');
  });

  it('fails on an exported provider (M3)', () => {
    const file = writeManifest(
      mutation().replace(
        'android:authorities="dev.berrydisco.mobile.androidx-startup"\n            android:exported="false"',
        'android:authorities="dev.berrydisco.mobile.androidx-startup"\n            android:exported="true"',
      ),
    );
    const result = run(['--path', file]);
    expect(result.status).toBe(1);
    expect(result.stderr).toContain('must not be exported');
  });
});
