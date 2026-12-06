import { Platform } from 'react-native';

/**
 * `FLAG_SECURE` on Android, capture blocking on iOS (SECURITY.md §4.2 M8).
 *
 * The credential screen sets it: a password, an email and a server address on a bus are exactly
 * what a screen recording is for. The player does not — a screenshot of the now-playing screen is
 * legitimate, and nothing secret is on it.
 *
 * The module is imported lazily so a Jest run (and the web harness) never loads a native module.
 * On web this is a no-op: the web build exists only to render screenshots.
 */
export async function setScreenCaptureBlocked(blocked: boolean): Promise<void> {
  if (Platform.OS === 'web') return;
  try {
    const capture = await import('expo-screen-capture');
    if (blocked) await capture.preventScreenCaptureAsync('credentials');
    else await capture.allowScreenCaptureAsync('credentials');
  } catch {
    // A platform that cannot prevent capture must not crash the screen that asks for it.
  }
}
