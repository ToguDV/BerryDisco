/**
 * The eviction policy, as one pure function.
 *
 * A phone has no disk to spare, so an explicit download list is also a storage budget. The rule
 * is the one `ADR-0007` states for cached reads and the roadmap repeats for audio:
 *
 * * only `ready` rows hold bytes and are candidates;
 * * the **least recently used** goes first, where "used" is the last local play, else the moment
 *   the download finished, else when it was queued — so a file downloaded but never played is
 *   evicted before an old favourite that was played this morning;
 * * a pinned row (the track currently playing) is never evicted, even if it is the oldest;
 * * ties break on track id, so the plan is deterministic for a given state.
 *
 * Nothing here deletes: it returns the ids whose files should go, and the engine removes them.
 */

import type { DownloadRecord } from './downloadTask';

export type EvictionPlan = {
  /** Ids to delete, least recently used first. */
  evict: string[];
  /** Bytes still on disk after the plan. */
  retainedBytes: number;
  /** Bytes the plan frees. */
  freedBytes: number;
};

function lastUsedAt(record: DownloadRecord): number {
  return record.lastPlayedAt ?? record.completedAt ?? record.createdAt;
}

/**
 * Plans the deletions needed to fit `budgetBytes`.
 *
 * `budgetBytes` of 0 or less is read as "no eviction" rather than "delete everything": a
 * misconfigured budget must not wipe the library (`DESIGN.md` P3 — every state is designed).
 */
export function planEviction(
  records: readonly DownloadRecord[],
  options: { budgetBytes: number; pinnedTrackIds?: readonly string[] },
): EvictionPlan {
  const ready = records.filter((record) => record.stage === 'ready');
  const total = ready.reduce((sum, record) => sum + record.sizeBytes, 0);
  if (options.budgetBytes <= 0 || total <= options.budgetBytes) {
    return { evict: [], retainedBytes: total, freedBytes: 0 };
  }

  const pinned = new Set(options.pinnedTrackIds ?? []);
  const candidates = ready
    .filter((record) => !pinned.has(record.trackId))
    .sort((left, right) => {
      const byUse = lastUsedAt(left) - lastUsedAt(right);
      if (byUse !== 0) return byUse;
      return left.trackId < right.trackId ? -1 : left.trackId > right.trackId ? 1 : 0;
    });

  const evict: string[] = [];
  let retainedBytes = total;
  for (const record of candidates) {
    if (retainedBytes <= options.budgetBytes) break;
    evict.push(record.trackId);
    retainedBytes -= record.sizeBytes;
  }
  return { evict, retainedBytes, freedBytes: total - retainedBytes };
}

/** Whether the ready downloads exceed the budget. Used by the screen's storage line. */
export function overBudget(
  records: readonly DownloadRecord[],
  budgetBytes: number,
): boolean {
  if (budgetBytes <= 0) return false;
  const total = records
    .filter((record) => record.stage === 'ready')
    .reduce((sum, record) => sum + record.sizeBytes, 0);
  return total > budgetBytes;
}

/** Bytes held by ready downloads: what the offline manager's storage line reports. */
export function readyBytes(records: readonly DownloadRecord[]): number {
  return records
    .filter((record) => record.stage === 'ready')
    .reduce((sum, record) => sum + record.sizeBytes, 0);
}
