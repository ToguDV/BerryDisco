/**
 * Expo config.
 *
 * Android security controls live here rather than in a committed `android/` folder: the native
 * project is generated (`expo prebuild`) from this file, so there is one place to read them and
 * no second manifest to drift. `src/design/appConfig.test.ts` asserts these values against the
 * generated tokens and against `docs/SECURITY.md` §4.2, the same way the Flutter client's
 * `manifest_test.dart` asserted its XML.
 *
 * Deliberate omissions:
 *  - no `scheme`, so prebuild adds no `VIEW` intent filter: there are no deep links at MVP
 *    (SECURITY.md §4.2 M4), and expo-router does not need one to navigate;
 *  - no `expo-notifications` permission beyond the media/upload ones the app exercises;
 *  - no cleartext exception. The Flutter client allowed cleartext on 127.0.0.1 only for its
 *    loopback stream proxy; the React Native client passes the bearer header to the audio
 *    module directly, so the proxy — and the exception — are gone.
 */

const CANVAS = '#0B0A0E';
const SUNKEN = '#07060A';

/** @type {import('expo/config').ExpoConfig} */
const config = {
  name: 'BerryDisco',
  slug: 'berrydisco',
  version: '0.1.1',
  orientation: 'portrait',
  userInterfaceStyle: 'dark',
  backgroundColor: CANVAS,
  assetBundlePatterns: ['**/*'],
  splash: {
    backgroundColor: CANVAS,
    resizeMode: 'contain',
  },
  android: {
    package: 'dev.berrydisco.mobile',
    versionCode: 101,
    allowBackup: false,
    // No `usesCleartextTraffic` key here: it is not an `ExpoConfig` field, so prebuild would
    // ignore it and the assertion would be a tautology. `expo-build-properties` (below) is what
    // writes `android:usesCleartextTraffic` into the generated manifest, and the merged-manifest
    // check reads it back (`scripts/check-generated-manifest.mjs`).
    softwareKeyboardLayoutMode: 'resize',
    permissions: [
      'INTERNET',
      'FOREGROUND_SERVICE',
      'FOREGROUND_SERVICE_DATA_SYNC',
      'FOREGROUND_SERVICE_MEDIA_PLAYBACK',
      'POST_NOTIFICATIONS',
      'WAKE_LOCK',
    ],
    // What the app does not exercise, even though a module would declare it:
    //  - RECEIVE_BOOT_COMPLETED: the queue resumes from SQLite on launch; nothing starts at boot;
    //  - RECORD_AUDIO: expo-audio declares it for recording, which this app never does;
    //  - SYSTEM_ALERT_WINDOW: React Native's dev overlay, not a release need;
    //  - READ/WRITE_EXTERNAL_STORAGE: the picker uses the Storage Access Framework, which needs
    //    no broad storage permission;
    //  - READ_MEDIA_IMAGES: expo-screen-capture declares it to save screenshots to the gallery;
    //    this app only blocks capture (SECURITY §4.2 M8) and never reads or writes an image;
    //  - VIBRATE: no haptics in the design system.
    blockedPermissions: [
      'RECEIVE_BOOT_COMPLETED',
      'RECORD_AUDIO',
      'SYSTEM_ALERT_WINDOW',
      'READ_EXTERNAL_STORAGE',
      'WRITE_EXTERNAL_STORAGE',
      'READ_MEDIA_IMAGES',
      'VIBRATE',
    ],
    navigationBar: { backgroundColor: SUNKEN, barStyle: 'light-content' },
  },
  web: {
    bundler: 'metro',
    // A single-page export: every route is reachable by URL for the screenshot harness and
    // there is no server-side rendering to mock.
    output: 'single',
    backgroundColor: CANVAS,
  },
  plugins: [
    'expo-router',
    'expo-secure-store',
    'expo-audio',
    'expo-sqlite',
    'expo-document-picker',
    // Local plugin: declares the upload foreground service (`modules/upload-keepalive`) in the
    // generated manifest, typed dataSync and unexported (A17).
    './plugins/withUploadForegroundService',
    // `expo-screen-capture` is autolinked and has no config plugin; the login screen calls
    // `preventScreenCaptureAsync()` (SECURITY.md §4.2 M8).
    'expo-system-ui',
    [
      'expo-build-properties',
      {
        android: {
          // Explicit even though targetSdk ≥ 28 already defaults to false: the property is a
          // security control, and Default is not a declaration. There is no loopback exception:
          // the stream proxy that needed one is gone (ADR-0018). This is the only place the
          // option is set — `ExpoConfig.android` has no such field.
          usesCleartextTraffic: false,
        },
      },
    ],
  ],
  experiments: {
    typedRoutes: false,
    tsconfigPaths: true,
  },
};

module.exports = { expo: config };
