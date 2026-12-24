import type { Track } from '@berrydisco/contracts';

export type TagWriteStatus = NonNullable<Track['tagWriteStatus']>;

/** Polling window after a PATCH returns `pending`/`running` (ADR-0015 §4, API.md §8.1). */
export const TAG_WRITE_POLL_INTERVAL_MS = 500;
export const TAG_WRITE_POLL_WINDOW_MS = 30_000;
export const TAG_WRITE_TIMEOUT_MESSAGE = 'Saving tags to the file timed out.';

export function isTagWritePending(status: string | null | undefined): boolean {
  return status === 'pending' || status === 'running';
}

export interface TagWritePollWindow {
  entityId: string;
  startedAt: number;
}

export interface TagWritePollDecision {
  intervalMs: number | false;
  window: TagWritePollWindow | null;
  /** The bounded window elapsed while the worker still reports pending/running. */
  timedOut: boolean;
}

/**
 * Bounded polling while the worker's file write is in flight. A terminal state (or a change
 * of entity) clears the window, so a later retry gets a fresh bounded window.
 */
export function nextTagWritePoll(input: {
  canWrite: boolean;
  status: string | null | undefined;
  entityId: string;
  window: TagWritePollWindow | null;
  now: number;
}): TagWritePollDecision {
  if (!input.canWrite || !isTagWritePending(input.status)) {
    return { intervalMs: false, window: null, timedOut: false };
  }
  const window =
    input.window?.entityId === input.entityId
      ? input.window
      : { entityId: input.entityId, startedAt: input.now };
  if (input.now - window.startedAt >= TAG_WRITE_POLL_WINDOW_MS) {
    return { intervalMs: false, window, timedOut: true };
  }
  return { intervalMs: TAG_WRITE_POLL_INTERVAL_MS, window, timedOut: false };
}

/** Human line for `tagWriteError`; stable codes from API.md §8.1 never surface raw. */
export function tagWriteReason(error: string | null | undefined, unsupported = false): string {
  switch (error) {
    case 'read_only':
      return 'the file is read-only';
    case 'disk_full':
      return 'the disk is full';
    case 'file_missing':
      return 'the audio file is missing';
    case 'verify_failed':
      return 'the rewritten file failed verification';
    case 'duplicate_content':
      return 'the rewritten file duplicates another track';
    case 'ebusy':
      return 'the file is busy';
    case 'unsupported_container':
      return 'this container cannot be tagged in place';
    case 'id3_version':
      return 'this ID3 version cannot be tagged in place';
    case 'fragmented_mp4':
      return 'fragmented MP4 cannot be tagged in place';
    default:
      if (error) return `tag write update: ${error}`;
      return unsupported
        ? 'this container cannot be tagged in place'
        : 'the file could not be updated';
  }
}

export function tagWriteFailedMessage(error: string | null | undefined): string {
  return `Saved to your library, but the file was not updated: ${tagWriteReason(error)}.`;
}

export function tagWriteUnsupportedMessage(error: string | null | undefined): string {
  return `Saved to your library only: ${tagWriteReason(error, true)}. This edit will not survive a rescan.`;
}
