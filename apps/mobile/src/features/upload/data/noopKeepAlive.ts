import type { UploadKeepAlive } from '../domain/uploadKeepAlive';

/**
 * The keep-alive this build ships: a no-op.
 *
 * **The native foreground service is the remaining Android-only piece of the upload port.**
 * The Flutter client used `flutter_foreground_task` (a Kotlin service plus an ongoing
 * notification with a Cancel action); React Native has no equivalent in this app, and adding
 * `react-native-background-actions` would be a new native dependency with its own manifest
 * entries — a change that needs an ADR and a device to verify, neither of which this host has
 * (`docs/qa/TESTING.md` §8).
 *
 * What that costs, and what it does not: a backgrounded app may stop transferring chunks when
 * Android freezes it, and there is no notification. It does **not** lose the queue — the rows
 * are in SQLite, the session is on the server and `receivedChunks` is re-read on the next
 * launch — so the guarantee that survives a process kill is still real: opening the sheet
 * resumes at the persisted offset. What it does not do is keep uploading while the screen is
 * off, which is exactly what the foreground service would add.
 *
 * `NoopUploadKeepAlive` is also what every test uses, so the engine's `begin`/`update`/`end`
 * calls are asserted through `RecordingKeepAlive` instead of a platform channel.
 */
export class NoopUploadKeepAlive implements UploadKeepAlive {
  async begin(): Promise<void> {
    // No service to start. See the comment above.
  }

  async update(): Promise<void> {
    // Nothing to redraw.
  }

  async end(): Promise<void> {
    // Nothing to stop.
  }
}
