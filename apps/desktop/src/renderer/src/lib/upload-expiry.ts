import type { UploadRow } from '@berrydisco/contracts';

/**
 * Retiring finished rows from the drawer.
 *
 * A folder import is hundreds of rows that are over: they still say "Imported", they still
 * take a line each, and the list turns into a scroll of things that already happened. The
 * user asked for the opposite: the drawer is the *work*, not the log. So a row that needs
 * nothing from anyone — imported, already in the library, cancelled — leaves the list five
 * seconds after it settled, and the footer's counts keep the record.
 *
 * `failure` stays: it is the one terminal state that needs the user, and `Retry failed`
 * lives on those rows. Everything else is deliberately hidden rather than deleted: the
 * engine keeps the queue (ADR-0007, so nothing the renderer hides is lost and `Clear
 * finished` is still what actually drops them), this only decides what is drawn.
 *
 * The settle time is the row's own `updatedAt`, which the engine stamps on the transition
 * and does not touch again, so hiding survives closing and reopening the drawer and needs
 * no per-row bookkeeping here.
 */
export const SETTLED_HIDE_MS = 5_000;

/** Terminal, and nothing for the user to do about it. `failed` is not one of these. */
const SETTLED: ReadonlySet<UploadRow['status']> = new Set<UploadRow['status']>([
  'done',
  'duplicate',
  'cancelled',
]);

export function isSettled(row: UploadRow): boolean {
  return SETTLED.has(row.status);
}

/** Terminal rows `Clear finished` actually removes (the engine also clears failed rows). */
const CLEARABLE: ReadonlySet<UploadRow['status']> = new Set<UploadRow['status']>([
  'done',
  'failed',
  'duplicate',
  'cancelled',
]);

export function finishedCount(rows: readonly UploadRow[]): number {
  let count = 0;
  for (const row of rows) if (CLEARABLE.has(row.status)) count += 1;
  return count;
}

/** Epoch ms the row settled at, or `null` while it is still moving. */
function settledAt(row: UploadRow): number | null {
  if (!SETTLED.has(row.status)) return null;
  const at = Date.parse(row.updatedAt);
  // A timestamp this client cannot read is treated as ancient, not as "now": the engine
  // always writes an ISO date, and a list that kept undated rows would grow without bound.
  return Number.isFinite(at) ? at : 0;
}

/** The rows the drawer still needs to draw, at `now`. */
export function hideSettled(rows: readonly UploadRow[], now: number): UploadRow[] {
  let hidden = 0;
  const visible: UploadRow[] = [];
  for (const row of rows) {
    const at = settledAt(row);
    if (at !== null && now - at >= SETTLED_HIDE_MS) {
      hidden += 1;
      continue;
    }
    visible.push(row);
  }
  // Same array when nothing expired, so a snapshot that changed nothing does not re-render.
  return hidden === 0 ? (rows as UploadRow[]) : visible;
}

/**
 * The next moment a row becomes due, or `null` when nothing is waiting.
 *
 * One timeout for the whole list, not one per row: 500 finished rows would otherwise be
 * 500 timers, and the drawer only needs to wake when the earliest row is due.
 */
export function nextSettleExpiry(rows: readonly UploadRow[], now: number): number | null {
  let next: number | null = null;
  for (const row of rows) {
    const at = settledAt(row);
    if (at === null) continue;
    const due = at + SETTLED_HIDE_MS;
    if (due <= now) continue;
    if (next === null || due < next) next = due;
  }
  return next;
}
