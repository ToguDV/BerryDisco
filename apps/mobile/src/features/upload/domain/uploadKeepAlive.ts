/**
 * Keeps the process alive while the queue is working.
 *
 * A port so the engine can be tested without a platform channel, and so the choice of mechanism
 * (Android foreground service) stays in `data/`.
 */
export type UploadKeepAlive = {
  /**
   * Starts the ongoing notification. The label follows `design/DESIGN.md` §5.4:
   * `Uploading 2 of 4 · 44%`.
   */
  begin(label: string): Promise<void>;
  /** Rewrites the notification's second line as the queue advances. */
  update(label: string): Promise<void>;
  /** Stops the service. Idempotent. */
  end(): Promise<void>;
};
