#!/usr/bin/env node
/**
 * Asserts the Android manifest that `expo prebuild` generated from `app.config.js`.
 *
 * The config test (`src/design/appConfig.test.ts`) proves what we asked for; this proves what
 * the platform actually receives once every module's manifest fragment is merged. It is the
 * successor to the Flutter client's `test/android/manifest_test.dart`: same controls, read from
 * the generated file instead of a committed one (ADR-0018).
 *
 * Run after `expo prebuild --platform android` (the `apk` job does, and `pnpm check:manifest`
 * runs it locally when `android/` exists). Exits 1 on any violation.
 */
import { readFileSync, existsSync } from 'node:fs';
import { join } from 'node:path';
import { XMLParser } from 'fast-xml-parser';

const manifestPath = join(process.cwd(), 'android/app/src/main/AndroidManifest.xml');
if (!existsSync(manifestPath)) {
  console.error(`No generated manifest at ${manifestPath}. Run: npx expo prebuild --platform android`);
  process.exit(1);
}

const parser = new XMLParser({
  ignoreAttributes: false,
  attributeNamePrefix: '@',
  // Keep the android:/tools: namespaces as literal attribute keys.
  removeNSPrefix: false,
});
const document = parser.parse(readFileSync(manifestPath, 'utf8'));
const manifest = document.manifest ?? {};
const application = manifest.application ?? {};

const failures = [];
const check = (label, actual, expected) => {
  if (actual !== expected) failures.push(`${label}: expected ${JSON.stringify(expected)}, got ${JSON.stringify(actual)}`);
};

const attr = (node, name) => node?.[`@${name}`] ?? node?.[`@android:${name}`];

// --- application-level controls ---------------------------------------------
check('usesCleartextTraffic', attr(application, 'android:usesCleartextTraffic'), 'false');
check('allowBackup', attr(application, 'android:allowBackup'), 'false');
if (!attr(application, 'android:dataExtractionRules')) {
  failures.push('dataExtractionRules must point at the secure-store extraction rules');
}
check('fullBackupContent', attr(application, 'android:fullBackupContent'), '@xml/secure_store_backup_rules');

// --- permissions --------------------------------------------------------------
const NODE = 'tools:node';
const permissions = [];
const blocked = [];
const asArray = (value) => (Array.isArray(value) ? value : value ? [value] : []);
for (const entry of asArray(manifest['uses-permission'])) {
  const name = String(attr(entry, 'android:name') ?? '').replace('android.permission.', '');
  if (entry[`@${NODE}`] === 'remove') blocked.push(name);
  else permissions.push(name);
}

const expectedPermissions = [
  'INTERNET',
  'FOREGROUND_SERVICE',
  'FOREGROUND_SERVICE_DATA_SYNC',
  'FOREGROUND_SERVICE_MEDIA_PLAYBACK',
  'POST_NOTIFICATIONS',
  'WAKE_LOCK',
  // expo-audio: audio focus and stream volume.
  'MODIFY_AUDIO_SETTINGS',
].sort();
check('granted permissions', permissions.sort().join(','), expectedPermissions.join(','));

const expectedBlocked = [
  'RECEIVE_BOOT_COMPLETED',
  'RECORD_AUDIO',
  'SYSTEM_ALERT_WINDOW',
  'READ_EXTERNAL_STORAGE',
  'WRITE_EXTERNAL_STORAGE',
  'VIBRATE',
].sort();
check('blocked permissions', blocked.sort().join(','), expectedBlocked.join(','));

// --- components ---------------------------------------------------------------
const components = [];
for (const kind of ['activity', 'activity-alias', 'service', 'receiver', 'provider']) {
  for (const entry of asArray(application[kind])) {
    components.push({ kind, name: attr(entry, 'android:name'), exported: attr(entry, 'android:exported'), node: entry });
  }
}
const exported = components.filter((entry) => entry.exported === 'true').map((entry) => entry.name);
check('exported components', exported.sort().join(','), '.MainActivity');

for (const entry of components) {
  if (entry.kind === 'provider' && entry.exported === 'true') {
    failures.push(`provider ${entry.name} must not be exported`);
  }
  if (entry.kind === 'provider' && entry.node?.['@android:grantUriPermissions'] === 'true') {
    failures.push(`provider ${entry.name} must not grant URI permissions`);
  }
}

const audio = components.find((entry) => entry.name === 'expo.modules.audio.service.AudioControlsService');
if (!audio) failures.push('expo-audio must declare its playback service');
else if (audio.exported !== 'false') failures.push('the playback service must not be exported');
else if (attr(audio.node, 'android:foregroundServiceType') !== 'mediaPlayback') {
  failures.push('the playback service must be typed mediaPlayback');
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
if (manifest['uses-feature'] || JSON.stringify(manifest).toLowerCase().includes('webview')) {
  // `uses-feature` is not forbidden in general; this only trips on a WebView declaration.
  if (JSON.stringify(manifest).toLowerCase().includes('webview')) failures.push('the manifest must not declare a WebView');
}

if (failures.length > 0) {
  console.error(`Android manifest violations (${failures.length}):`);
  for (const failure of failures) console.error(`  - ${failure}`);
  process.exit(1);
}
console.log('android manifest: cleartext denied, backups off, exact permission set, one exported component.');
