#!/usr/bin/env node
/**
 * Wires the upload keystore into the **generated** Android project: `expo prebuild` writes
 * `android/app/build.gradle` with a single `debug` signing config and points the release build
 * type at it ("Caution! In production, you need to generate your own keystore file"). That file
 * is generated and gitignored, so the release signing config cannot be committed there — it is
 * applied here, after prebuild, from `android/key.properties` when that file exists.
 *
 * CI reconstructs both files from the `ANDROID_KEYSTORE_*` repository secrets before running
 * this script (docs/ops/CI_CD.md §9); a local build without them keeps the template's behaviour
 * (release signed with the debug key) instead of failing on a keystore nobody has. This script
 * only rewires the Gradle configuration — it never reads the keystore or its passwords.
 *
 * Every anchor is asserted to occur exactly once: if a future Expo template reshapes
 * `build.gradle`, the script fails loudly instead of silently shipping a debug-signed APK
 * under a release name.
 *
 * Usage:
 *
 *   node scripts/apply-release-signing.mjs [--path <build.gradle>]
 *
 * `--path` is for tests. Without it, `android/app/build.gradle` under the current directory is
 * patched in place. Running it twice is a no-op. Exits 1 when an anchor is missing or ambiguous.
 */
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';

/** Relative to the app directory: where `expo prebuild` writes the application module. */
const DEFAULT_BUILD_GRADLE = join('android', 'app', 'build.gradle');

/** Marker left by a previous run, so a second application is a no-op rather than a failure. */
const APPLIED_MARKER = 'def keystorePropertiesFile = rootProject.file("key.properties")';

const PROPERTIES_BLOCK = `${APPLIED_MARKER}
def keystoreProperties = new Properties()
if (keystorePropertiesFile.exists()) {
    keystoreProperties.load(new FileInputStream(keystorePropertiesFile))
}`;

const RELEASE_SIGNING_CONFIG = `        release {
            if (keystorePropertiesFile.exists()) {
                storeFile file(keystoreProperties['storeFile'])
                storePassword keystoreProperties['storePassword']
                keyAlias keystoreProperties['keyAlias']
                keyPassword keystoreProperties['keyPassword']
            }
        }`;

/** Replace `anchor`, which must occur exactly once, or throw naming the anchor that moved. */
function replaceOnce(source, anchor, replacement, label) {
  const occurrences = source.split(anchor).length - 1;
  if (occurrences !== 1) {
    throw new Error(
      `${label}: expected exactly one occurrence in build.gradle, found ${occurrences}. ` +
        'The generated template has changed; update scripts/apply-release-signing.mjs.',
    );
  }
  return source.replace(anchor, replacement);
}

/**
 * The patched `build.gradle`, or the input unchanged when the patch is already applied.
 * Pure: all file IO lives in `main()`, so a test can drive it against a fixture string.
 */
export function applyReleaseSigning(source) {
  if (source.includes(APPLIED_MARKER)) return source;

  let patched = replaceOnce(
    source,
    'def projectRoot = rootDir.getAbsoluteFile().getParentFile().getAbsolutePath()',
    `def projectRoot = rootDir.getAbsoluteFile().getParentFile().getAbsolutePath()

/**
 * Release signing (scripts/apply-release-signing.mjs): populated from android/key.properties
 * when CI reconstructs the upload keystore; absent locally, release falls back to debug signing.
 */
${PROPERTIES_BLOCK}`,
    'key.properties loading',
  );

  patched = replaceOnce(
    patched,
    `    signingConfigs {
        debug {`,
    `    signingConfigs {
${RELEASE_SIGNING_CONFIG}
        debug {`,
    'release signing config',
  );

  // The debug build type carries the same `signingConfig signingConfigs.debug` line at the same
  // indent, so the anchor includes the template's own caution comment, which precedes only the
  // release one.
  patched = replaceOnce(
    patched,
    `            // Caution! In production, you need to generate your own keystore file.
            // see https://reactnative.dev/docs/signed-apk-android.
            signingConfig signingConfigs.debug`,
    `            // Caution! In production, you need to generate your own keystore file.
            // see https://reactnative.dev/docs/signed-apk-android.
            signingConfig keystorePropertiesFile.exists() ? signingConfigs.release : signingConfigs.debug`,
    'release build type signing config',
  );

  return patched;
}

/** `--path <file>` and `--path=<file>`. Anything else is a usage error, not a silent ignore. */
export function parseArgs(argv = []) {
  let explicitPath;
  for (let index = 0; index < argv.length; index += 1) {
    const arg = argv[index];
    if (arg === '--path' || arg === '-p') {
      explicitPath = argv[index + 1];
      if (!explicitPath) throw new Error(`${arg} needs a value: ${arg} <build.gradle>`);
      index += 1;
    } else if (arg.startsWith('--path=')) {
      explicitPath = arg.slice('--path='.length);
      if (!explicitPath) throw new Error('--path needs a value: --path=<build.gradle>');
    } else {
      throw new Error(
        `Unknown argument: ${arg}. Usage: apply-release-signing.mjs [--path <build.gradle>]`,
      );
    }
  }
  return { explicitPath };
}

function main(argv = process.argv.slice(2)) {
  let buildGradlePath;
  try {
    const { explicitPath } = parseArgs(argv);
    buildGradlePath = explicitPath ?? DEFAULT_BUILD_GRADLE;
  } catch (error) {
    console.error(error instanceof Error ? error.message : String(error));
    return 1;
  }

  let source;
  try {
    source = readFileSync(buildGradlePath, 'utf8');
  } catch {
    console.error(
      `No build.gradle at ${buildGradlePath}. Generate the native project first: ` +
        'pnpm exec expo prebuild --platform android --no-install',
    );
    return 1;
  }

  let patched;
  try {
    patched = applyReleaseSigning(source);
  } catch (error) {
    console.error(error instanceof Error ? error.message : String(error));
    return 1;
  }

  if (patched === source) {
    console.log(`${buildGradlePath}: release signing already applied, nothing to do.`);
    return 0;
  }
  writeFileSync(buildGradlePath, patched);
  console.log(
    `${buildGradlePath}: release signing wired to android/key.properties ` +
      '(debug signing remains the fallback when the file is absent).',
  );
  return 0;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  process.exitCode = main();
}
