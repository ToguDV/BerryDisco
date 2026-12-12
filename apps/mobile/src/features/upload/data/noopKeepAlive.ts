import type { UploadKeepAlive } from '../domain/uploadKeepAlive';

/**
 * The fallback keep-alive: a no-op.
 *
 * The Android build delegates to `NativeUploadKeepAlive` (`modules/upload-keepalive`, A17:
 * a `dataSync` foreground service with an ongoing notification, declared by
 * `plugins/withUploadForegroundService.js`). This class remains for web, tests, and any build
 * where the native module is absent.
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
