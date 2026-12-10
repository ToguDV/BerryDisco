import type { PlaybackResume } from '@berrydisco/contracts';

/** A resume offer is noise under three seconds in; the playhead has not settled yet. */
export const MIN_RESUME_MS = 3_000;
/** Within fifteen seconds of the end there is nothing worth resuming. */
export const RESUME_TAIL_MS = 15_000;

/**
 * The newest resumable position from another device, or `null`. The server answers newest
 * first and latest-per-(device, track); the client's own device is excluded because this is
 * the cross-device prompt — the local queue already owns this device's playback. Completed
 * listens are finished, not offers.
 */
export function pickResumeCandidate(
  items: readonly PlaybackResume[],
  ownDeviceId: string | null | undefined,
): PlaybackResume | null {
  for (const item of items) {
    if (item.deviceId === ownDeviceId) continue;
    if (item.completed) continue;
    if (item.positionMs < MIN_RESUME_MS) continue;
    return item;
  }
  return null;
}

/** Whether `positionMs` is a real mid-track offset for a track of `durationMs`. */
export function isResumableAt(positionMs: number, durationMs: number): boolean {
  if (positionMs < MIN_RESUME_MS) return false;
  if (durationMs <= 0) return true;
  return positionMs <= durationMs - RESUME_TAIL_MS;
}
