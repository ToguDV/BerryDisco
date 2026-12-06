import type { UploadRow } from '@berrydisco/contracts';

/**
 * The upload drawer's copy, as pure functions.
 *
 * The rule this file exists for: a `429` is one state with one wait, not one red
 * line per file per attempt (`design/DESIGN.md` §1.1 R1, §7). The live failure
 * showed 1039 rows and a red "Too many attempts" under each of them.
 */

const PENDING = new Set<UploadRow['status']>(['queued', 'hashing', 'uploading']);

/** Files a "Stop all" would actually stop: not imported, not importing. */
export function stoppableCount(rows: readonly UploadRow[]): number {
  return rows.filter((row) => PENDING.has(row.status)).length;
}

/** `Stop 12 uploads`, or empty when there is nothing to stop. */
export function stopLabel(count: number): string {
  if (count <= 0) return '';
  return `Stop ${count} ${count === 1 ? 'upload' : 'uploads'}`;
}

/** `43 min`, `40 s`. Rounded up: the user waits at least this long. */
export function formatWait(ms: number): string {
  if (ms <= 0) return '0 s';
  if (ms < 60_000) return `${Math.ceil(ms / 1000)} s`;
  return `${Math.ceil(ms / 60_000)} min`;
}

/**
 * The single pacing line. `null` when nothing is waiting, so the footer falls
 * back to its counts and no sentence is rendered for no reason.
 */
export function waitingLine(rows: readonly UploadRow[]): string | null {
  let longest = 0;
  for (const row of rows) {
    if (row.retryAfterMs !== null && row.retryAfterMs > longest) longest = row.retryAfterMs;
  }
  if (longest <= 0) return null;
  return `Paused · ${formatWait(longest)}`;
}

/** `Stopped 12 uploads`: the settled line a bulk cancel leaves behind. */
export function stoppedLine(count: number): string | null {
  if (count <= 0) return null;
  return `Stopped ${count} ${count === 1 ? 'upload' : 'uploads'}`;
}

export interface UploadFooter {
  stopVisible: boolean;
  stopLabel: string;
  waiting: string | null;
  settled: string | null;
}

export function uploadFooter(
  rows: readonly UploadRow[],
  stoppedCount: number,
): UploadFooter {
  const stoppable = stoppableCount(rows);
  return {
    stopVisible: stoppable > 0,
    stopLabel: stopLabel(stoppable),
    waiting: waitingLine(rows),
    settled: stoppedLine(stoppedCount),
  };
}
