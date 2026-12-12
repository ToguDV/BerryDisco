#!/usr/bin/env node
/**
 * Asserts the **merged** Android manifest: the output of the Android Gradle Plugin's manifest
 * merger, not the file `expo prebuild` writes.
 *
 * `expo prebuild` generates `android/app/src/main/AndroidManifest.xml` from `app.config.js`. That
 * file is the merger's *input*: every library fragment — expo-audio's playback service, the
 * providers and permissions a dependency declares, the `tools:node="remove"` nodes that drop a
 * permission again — is only folded in when AGP runs `process<Variant>Manifest`, which writes
 * `android/app/build/intermediates/merged_manifests/<variant>/…/AndroidManifest.xml`. Asserting
 * the input would say nothing about what the platform actually receives, so this script reads
 * the output and fails on a permission a module smuggled in, an exported component that is not
 * the launcher, a `VIEW` filter, an exported provider or a missing playback service
 * (`docs/SECURITY.md` §4.2 M1–M4, M7, M10, M12). It is the successor to the Flutter client's
 * `test/android/manifest_test.dart`: same controls, read from the merged file instead of a
 * committed one (ADR-0018).
 *
 * Usage:
 *
 *   node scripts/check-generated-manifest.mjs [--path <AndroidManifest.xml>]
 *
 * `--path` (or `MANIFEST_PATH=<AndroidManifest.xml>`) is for tests and for checking one specific
 * artefact. Without either, the newest file under
 * `android/app/build/intermediates/merged_manifests/{release,debug}/**` is used, **release first**:
 * the debug variant allows cleartext for Metro, takes `SYSTEM_ALERT_WINDOW` from React Native's dev
 * overlay and re-adds a permission the main manifest removed, so it is not the artefact to assert.
 * When there is none, the script fails with the Gradle task that produces it instead of guessing.
 *
 * Exits 1 on any violation. `resolveManifestPath()` and `checkManifest()` are exported so the
 * same rules can be exercised from a test without a Gradle run.
 */
import { readFileSync, readdirSync, statSync, existsSync } from 'node:fs';
import { join, resolve as resolvePath } from 'node:path';
import { pathToFileURL } from 'node:url';
import { XMLParser } from 'fast-xml-parser';

/** Relative to the app directory: where AGP's manifest merger writes its output. */
const MERGED_MANIFEST_ROOT = join('android', 'app', 'build', 'intermediates', 'merged_manifests');
const VARIANTS = ['release', 'debug'];

const isInside = (path, dir) => path.split(/[\\/]/).includes(dir);

/**
 * Every merged manifest under `<cwd>/android`, newest first. `readdirSync` with `recursive` is
 * avoided on purpose: the nesting differs between AGP versions
 * (`merged_manifests/debug/AndroidManifest.xml` and
 * `merged_manifests/debug/processDebugManifest/AndroidManifest.xml` both exist in the wild).
 */
export function findMergedManifests({ cwd = process.cwd() } = {}) {
  const found = [];
  const walk = (dir) => {
    let entries;
    try {
      entries = readdirSync(dir, { withFileTypes: true });
    } catch {
      return;
    }
    for (const entry of entries) {
      const path = join(dir, entry.name);
      if (entry.isDirectory()) walk(path);
      else if (entry.isFile() && entry.name === 'AndroidManifest.xml') found.push(path);
    }
  };
  for (const variant of VARIANTS) walk(join(cwd, MERGED_MANIFEST_ROOT, variant));
  return found
    .map((path) => ({
      path,
      // `release` wins even when a stale debug merge is newer: the security controls describe the
      // shipping build, and a debug variant legitimately relaxes cleartext and permissions.
      variant: isInside(path, 'release') ? 'release' : 'debug',
      mtimeMs: statSync(path).mtimeMs,
    }))
    .sort((a, b) => {
      if (a.variant !== b.variant) return a.variant === 'release' ? -1 : 1;
      return b.mtimeMs - a.mtimeMs || a.path.localeCompare(b.path);
    });
}

/**
 * The manifest file to assert. Throws an actionable error rather than falling back to the
 * prebuild input, because a check that silently reads the wrong file is worse than no check.
 */
export function resolveManifestPath({ cwd = process.cwd(), explicitPath, env = process.env } = {}) {
  const requested = explicitPath ?? env.MANIFEST_PATH;
  if (requested) {
    const path = resolvePath(cwd, requested);
    if (!existsSync(path)) {
      throw new Error(
        `No manifest at ${path}. --path / MANIFEST_PATH must name an AndroidManifest.xml that exists.`,
      );
    }
    return path;
  }

  const [newest] = findMergedManifests({ cwd });
  if (!newest) {
    throw new Error(
      [
        `No merged Android manifest under ${join(cwd, MERGED_MANIFEST_ROOT)}.`,
        '',
        'This check reads the output of the Android manifest merger. The prebuild file',
        'android/app/src/main/AndroidManifest.xml is that merger\'s input: it carries none of',
        'the library fragments, so it cannot stand in for the merged manifest. Generate it first:',
        '',
        '  npx expo prebuild --platform android --no-install',
        '  cd android && ./gradlew :app:processReleaseManifest --no-daemon',
        '',
        'Or assert one specific file: --path <AndroidManifest.xml> / MANIFEST_PATH=<AndroidManifest.xml>.',
      ].join('\n'),
    );
  }
  return newest.path;
}

/** `<manifest>` from the XML text, with `android:`/`tools:` kept as literal attribute keys. */
export function parseManifest(xml) {
  const parser = new XMLParser({
    ignoreAttributes: false,
    attributeNamePrefix: '@',
    // Keep the android:/tools: namespaces as literal attribute keys.
    removeNSPrefix: false,
  });
  return parser.parse(xml);
}

const attr = (node, name) => node?.[`@${name}`] ?? node?.[`@android:${name}`];
const asArray = (value) => (Array.isArray(value) ? value : value ? [value] : []);

/**
 * Every violation in a parsed manifest, as human-readable strings. Pure: same document in, same
 * list out, no file system and no exit code.
 */
export function checkManifest(document) {
  const manifest = document?.manifest ?? {};
  const application = manifest.application ?? {};

  const failures = [];
  const check = (label, actual, expected) => {
    if (actual !== expected) {
      failures.push(`${label}: expected ${JSON.stringify(expected)}, got ${JSON.stringify(actual)}`);
    }
  };

  // --- application-level controls ---------------------------------------------
  check('usesCleartextTraffic', attr(application, 'android:usesCleartextTraffic'), 'false');
  check('allowBackup', attr(application, 'android:allowBackup'), 'false');
  if (!attr(application, 'android:dataExtractionRules')) {
    failures.push('dataExtractionRules must point at the secure-store extraction rules');
  }
  check('fullBackupContent', attr(application, 'android:fullBackupContent'), '@xml/secure_store_backup_rules');

  // --- permissions --------------------------------------------------------------
  // The package name decides the app's own signature permission, and the merger may keep
  // `android:name=".MainActivity"` or expand it to `<package>.MainActivity`; both name the same
  // class, and the prefix must not decide whether a control passes.
  const packageName = attr(manifest, 'package');

  const NODE = 'tools:node';
  const permissions = [];
  for (const entry of asArray(manifest['uses-permission'])) {
    // The merger consumes `tools:node="remove"` and does not write the removed node into its
    // output, so a blocked permission is asserted by its *absence* below.
    if (entry[`@${NODE}`] === 'remove') continue;
    permissions.push(String(attr(entry, 'android:name') ?? '').replace('android.permission.', ''));
  }

  // The exact set a release build may carry, and where each one comes from. A new entry here is a
  // module declaring a permission the app does not use: decide it (and block it in app.config.js)
  // instead of appending it silently.
  const expectedPermissions = [
    'INTERNET',
    'FOREGROUND_SERVICE',                       // upload foreground service
    'FOREGROUND_SERVICE_DATA_SYNC',
    'FOREGROUND_SERVICE_MEDIA_PLAYBACK',        // expo-audio's playback service
    'POST_NOTIFICATIONS',                       // playback and upload notifications
    'WAKE_LOCK',
    'MODIFY_AUDIO_SETTINGS',                    // expo-audio: audio focus and stream volume
    'ACCESS_NETWORK_STATE',                     // media3/ExoPlayer: network streaming
    'DETECT_SCREEN_CAPTURE',                    // expo-screen-capture, SECURITY §4.2 M8
    'USE_BIOMETRIC',                            // expo-secure-store: normal permission, no prompt
    'USE_FINGERPRINT',
    `${packageName}.DYNAMIC_RECEIVER_NOT_EXPORTED_PERMISSION`, // androidx.core runtime receivers
  ].sort();
  check('granted permissions', permissions.sort().join(','), expectedPermissions.join(','));

  // `android.blockedPermissions` in app.config.js. The merge drops them, so the control is that
  // none of them is granted — not that the merge output contains the removal directive.
  const forbiddenPermissions = [
    'RECEIVE_BOOT_COMPLETED',
    'RECORD_AUDIO',
    'SYSTEM_ALERT_WINDOW',
    'READ_EXTERNAL_STORAGE',
    'WRITE_EXTERNAL_STORAGE',
    'READ_MEDIA_IMAGES',
    'VIBRATE',
  ];
  for (const name of forbiddenPermissions) {
    if (permissions.includes(name)) {
      failures.push(
        `blocked permission ${name} is granted: android.blockedPermissions did not take effect`,
      );
    }
  }

  // --- components ---------------------------------------------------------------
  const stripPackage = (name) =>
    packageName && typeof name === 'string' && name.startsWith(`${packageName}.`)
      ? name.slice(packageName.length)
      : name;

  const components = [];
  for (const kind of ['activity', 'activity-alias', 'service', 'receiver', 'provider']) {
    for (const entry of asArray(application[kind])) {
      components.push({
        kind,
        name: stripPackage(attr(entry, 'android:name')),
        exported: attr(entry, 'android:exported'),
        node: entry,
      });
    }
  }

  // The launcher, plus AndroidX's profile installer. The latter is exported with
  // `android:permission="android.permission.DUMP"`, which only the system holds, so it is not an
  // entry point; the guard is asserted rather than assumed.
  const PROFILE_INSTALLER = 'androidx.profileinstaller.ProfileInstallReceiver';
  const exported = components.filter((entry) => entry.exported === 'true').map((entry) => entry.name);
  check(
    'exported components',
    exported.sort().join(','),
    ['.MainActivity', PROFILE_INSTALLER].sort().join(','),
  );
  const profileInstaller = components.find((entry) => entry.name === PROFILE_INSTALLER);
  if (!profileInstaller) {
    failures.push('AndroidX profileinstaller must declare ProfileInstallReceiver');
  } else if (attr(profileInstaller.node, 'android:permission') !== 'android.permission.DUMP') {
    failures.push('ProfileInstallReceiver must stay guarded by android.permission.DUMP');
  }

  // The document picker hands a scoped URI to another app through expo-file-system's provider; its
  // paths are pinned by `@xml/file_system_provider_paths`. Every other provider must not grant.
  const FILE_PROVIDER = 'expo.modules.filesystem.FileSystemFileProvider';
  for (const entry of components) {
    if (entry.kind === 'provider' && entry.exported === 'true') {
      failures.push(`provider ${entry.name} must not be exported`);
    }
    if (
      entry.kind === 'provider' &&
      entry.name !== FILE_PROVIDER &&
      entry.node?.['@android:grantUriPermissions'] === 'true'
    ) {
      failures.push(`provider ${entry.name} must not grant URI permissions`);
    }
  }

  const audio = components.find((entry) => entry.name === 'expo.modules.audio.service.AudioControlsService');
  if (!audio) failures.push('expo-audio must declare its playback service');
  else if (audio.exported !== 'false') failures.push('the playback service must not be exported');
  else if (attr(audio.node, 'android:foregroundServiceType') !== 'mediaPlayback') {
    failures.push('the playback service must be typed mediaPlayback');
  }

  const upload = components.find(
    (entry) => entry.name === 'expo.modules.uploadkeepalive.UploadForegroundService',
  );
  if (!upload) failures.push('the upload keep-alive foreground service must be declared (A17)');
  else if (upload.exported !== 'false') failures.push('the upload foreground service must not be exported');
  else if (attr(upload.node, 'android:foregroundServiceType') !== 'dataSync') {
    failures.push('the upload foreground service must be typed dataSync');
  }

  // --- no deep links, no WebView ------------------------------------------------
  const intentFilters = [];
  for (const entry of asArray(application.activity)) {
    for (const filter of asArray(entry['intent-filter'])) intentFilters.push(filter);
  }
  for (const filter of intentFilters) {
    const actions = asArray(filter.action).map((action) => attr(action, 'android:name'));
    if (actions.includes('android.intent.action.VIEW')) {
      failures.push('a VIEW intent filter is a deep link; there are none at MVP (SECURITY §4.2 M4)');
    }
  }
  if (JSON.stringify(manifest).toLowerCase().includes('webview')) {
    failures.push('the manifest must not declare a WebView');
  }

  return failures;
}

/** `--path <file>` and `--path=<file>`. Anything else is a usage error, not a silent ignore. */
export function parseArgs(argv = []) {
  let explicitPath;
  for (let index = 0; index < argv.length; index += 1) {
    const arg = argv[index];
    if (arg === '--path' || arg === '-p') {
      explicitPath = argv[index + 1];
      if (!explicitPath) throw new Error(`${arg} needs a value: ${arg} <AndroidManifest.xml>`);
      index += 1;
    } else if (arg.startsWith('--path=')) {
      explicitPath = arg.slice('--path='.length);
      if (!explicitPath) throw new Error('--path needs a value: --path=<AndroidManifest.xml>');
    } else {
      throw new Error(
        `Unknown argument: ${arg}. Usage: check-generated-manifest.mjs [--path <AndroidManifest.xml>]`,
      );
    }
  }
  return { explicitPath };
}

function main(argv = process.argv.slice(2)) {
  let manifestPath;
  try {
    const { explicitPath } = parseArgs(argv);
    manifestPath = resolveManifestPath({ explicitPath });
  } catch (error) {
    console.error(error instanceof Error ? error.message : String(error));
    return 1;
  }

  const document = parseManifest(readFileSync(manifestPath, 'utf8'));
  const failures = checkManifest(document);
  if (failures.length > 0) {
    console.error(`Android manifest violations in ${manifestPath} (${failures.length}):`);
    for (const failure of failures) console.error(`  - ${failure}`);
    return 1;
  }
  console.log(
    `android manifest (${manifestPath}): cleartext denied, backups off, exact permission set, launcher (and the DUMP-guarded profile installer) the only exports.`,
  );
  return 0;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  process.exitCode = main();
}
