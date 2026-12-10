/**
 * The bridge between the player and the download list.
 *
 * `playback.ts` is imported by every screen that can play, and the download engine needs
 * `expo-sqlite` and `expo-file-system`. Rather than pull those into the player's module graph,
 * the engine registers itself here once (`downloadsRuntime.ts`), and the resolver reads whatever
 * is registered:
 *
 * * **registered** — a track with a `ready` row plays its local file (offline playback);
 * * **not registered** — the plain stream resolver, which is what every player test and every
 *   screen that never opens a download sees.
 *
 * A registry, not a global hook, so a test can install a fake store without touching the player.
 */

import type { DownloadStore } from '../domain/downloadPorts';
import type { DownloadRecord } from '../domain/downloadTask';

export type OfflinePlaybackRegistration = {
  store: Pick<DownloadStore, 'get'>;
  markPlayed?: (trackId: string) => Promise<void>;
  pin?: (trackId: string | null) => void;
  /** Whether a `ready` row's file survived on disk; absent means the row is trusted. */
  exists?: (localUri: string) => boolean | Promise<boolean>;
  /** Degrades a `ready` row whose file `exists` just reported missing. */
  onMissingFile?: (record: DownloadRecord) => Promise<void>;
};

let registration: OfflinePlaybackRegistration | null = null;

export function registerOfflinePlayback(next: OfflinePlaybackRegistration): void {
  registration = next;
}

/** Tests restore the player's default behaviour with `registerOfflinePlayback(null)`. */
export function clearOfflinePlayback(): void {
  registration = null;
}

export function offlinePlaybackRegistration(): OfflinePlaybackRegistration | null {
  return registration;
}
