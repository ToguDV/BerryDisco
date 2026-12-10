/**
 * Multi-device resume, decided without a network.
 *
 * `GET /server/playback` returns the latest play event per `(deviceId, trackId)` pair — including
 * this device's own rows. Two rules make that list usable as a resume offer, and both live here so
 * the player has no arithmetic of its own:
 *
 * 1. **This device is not "another device".** Continuing where this phone stopped is what the
 *    seek bar already does; an offer to resume your own position is a prompt with no purpose.
 * 2. **Only a meaningful position is offered.** `isResumable` (in `playerMachine.ts`) sets the
 *    floor and the ceiling; a position inside the intro or at the very end is noise.
 *
 * The presentation layer asks for one track (`?trackId=`), so a queue of 40 rows costs one request
 * per track started, not one per queue. `DESIGN.md` §11.3 leaves the copy open until the endpoint
 * exists; §7's copy budget closes it: one action, verb and object, at most three words.
 */

/** One row of `GET /server/playback`, as the client keeps it. */
export type ResumeRow = {
  deviceId: string;
  trackId: string;
  /** Client-reported playhead, or `msPlayed` when the event carried none. */
  positionMs: number;
  completed: boolean;
  receivedAt: string;
  source: 'desktop' | 'android' | 'cli' | 'unknown';
};

/**
 * The position to offer for a track, from every device's rows.
 *
 * Rows are ordered newest-first by the server; the newest row from another device wins, and a
 * completed listen disqualifies its row: a track that reached its end has nothing to continue.
 * Returns null when the only rows are this device's, when every row is completed, or when there is
 * no row at all.
 */
export function resumePositionFrom(
  rows: readonly ResumeRow[],
  options: { selfDeviceId: string; trackId: string },
): number | null {
  const candidates = rows
    .filter((row) => row.trackId === options.trackId)
    .filter((row) => row.deviceId !== options.selfDeviceId)
    .filter((row) => !row.completed);
  const newest = candidates.reduce<ResumeRow | null>(
    (best, row) => (best === null || row.receivedAt > best.receivedAt ? row : best),
    null,
  );
  if (newest === null) return null;
  return Number.isFinite(newest.positionMs) ? newest.positionMs : null;
}
