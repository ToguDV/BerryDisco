import type { SQLiteDatabase } from 'expo-sqlite';

import { openAppDatabase } from '@/core/storage/appDatabase';

import type { MutationQueue, PlaylistMutation, QueuedMutation } from '../domain/mutations';

/** The second table in the app's one database (see `core/storage/appDatabase.ts`). */
const TABLE = 'playlist_mutations';

/** Explicit column list: no `SELECT *` (AGENTS §5). */
const COLUMNS = ['id', 'batch_key', 'operation', 'created_at'] as const;
const COLUMN_LIST = COLUMNS.join(', ');

/** `IN (?,?,…)` for the rows one statement addresses. */
function placeholders(count: number): string {
  return Array.from({ length: count }, () => '?').join(', ');
}

type MutationRow = {
  id: number;
  batch_key: string;
  operation: string;
  created_at: number;
};

export type SqliteMutationQueueDeps = {
  /** Defaults to the app's one database. */
  databaseName?: string;
  /** Injected by a test that has a driver; this host has none (see the class comment). */
  open?: () => Promise<SQLiteDatabase>;
};

/**
 * The offline playlist queue in SQLite, next to the upload queue.
 *
 * One row per operation, one `INSERT` per edit, one `UPDATE` to seal a batch and one `DELETE` per
 * acknowledged set of rows. The database lives in the app's own directory, so a queued playlist edit
 * survives a process kill — which is the whole point of the M3 exception in ADR-0007 — and the batch
 * key is stored with the rows, so the replay after a restart is the byte-identical request the
 * server already knows.
 *
 * `sealed` (schema version 3) is the durable half of rule 1 in `domain/mutations.ts`: a batch that
 * has been sent stops accepting rows, so an edit made while the request was in flight — or after a
 * process kill that left the rows unacknowledged — gets a fresh key instead of riding one the
 * server would answer from its stored response.
 *
 * **Not exercised by this host's test suite** (no device, no `expo-sqlite` driver): the SQL below is
 * the shipping statement set, and the same contract is tested against `MemoryMutationQueue`.
 */
export class SqliteMutationQueue implements MutationQueue {
  static readonly table = TABLE;

  private readonly opener: () => Promise<SQLiteDatabase>;
  private opening: Promise<SQLiteDatabase> | null = null;

  constructor(deps: SqliteMutationQueueDeps = {}) {
    this.opener = deps.open
      ? deps.open
      : () => openAppDatabase(deps.databaseName ? { databaseName: deps.databaseName } : {});
  }

  private get db(): Promise<SQLiteDatabase> {
    this.opening ??= this.opener();
    return this.opening;
  }

  async enqueue(
    operation: PlaylistMutation,
    options: { newKey: () => string; now: number },
  ): Promise<QueuedMutation> {
    const db = await this.db;
    const open = await db.getFirstAsync<{ batch_key: string; sealed: number }>(
      `SELECT batch_key, sealed FROM ${TABLE} ORDER BY id DESC LIMIT 1`,
    );
    const joinable = open !== null && open.sealed === 0;
    const batchKey = joinable ? open.batch_key : options.newKey();
    const result = await db.runAsync(
      `INSERT INTO ${TABLE} (batch_key, operation, created_at, sealed) VALUES (?, ?, ?, 0)`,
      [batchKey, JSON.stringify(operation), options.now],
    );
    return { localId: result.lastInsertRowId, batchKey, operation, createdAt: options.now };
  }

  async pending(limit = 100): Promise<QueuedMutation[]> {
    const db = await this.db;
    const rows = await db.getAllAsync<MutationRow>(
      `SELECT ${COLUMN_LIST} FROM ${TABLE} ORDER BY id ASC LIMIT ?`,
      [Math.max(0, limit)],
    );
    return rows.map(rowFromRow);
  }

  async seal(
    batchKey: string,
    sent: readonly number[],
    options: { newKey: () => string },
  ): Promise<number> {
    const db = await this.db;
    // Closed before it is counted: nothing may join those rows, whatever happens next.
    await db.runAsync(`UPDATE ${TABLE} SET sealed = 1 WHERE batch_key = ?`, [batchKey]);
    if (sent.length === 0) return 0;
    // The rows of the batch the request did not carry, moved to a fresh key. A kill between these
    // two statements is self-healing: the next seal repeats both.
    const moved = await db.runAsync(
      `UPDATE ${TABLE} SET batch_key = ?, sealed = 0 WHERE batch_key = ? AND id NOT IN (${placeholders(sent.length)})`,
      [options.newKey(), batchKey, ...sent],
    );
    return moved.changes;
  }

  async acknowledge(localIds: readonly number[]): Promise<void> {
    if (localIds.length === 0) return;
    const db = await this.db;
    await db.runAsync(
      `DELETE FROM ${TABLE} WHERE id IN (${placeholders(localIds.length)})`,
      [...localIds],
    );
  }

  async clear(): Promise<void> {
    const db = await this.db;
    await db.runAsync(`DELETE FROM ${TABLE}`);
  }

  async count(): Promise<number> {
    const db = await this.db;
    const row = await db.getFirstAsync<{ total: number }>(`SELECT count(*) AS total FROM ${TABLE}`);
    return row?.total ?? 0;
  }
}

/** The row to the domain value. A row the client cannot decode is a bug, not a silent skip. */
function rowFromRow(row: MutationRow): QueuedMutation {
  return {
    localId: row.id,
    batchKey: row.batch_key,
    operation: JSON.parse(row.operation) as PlaylistMutation,
    createdAt: row.created_at,
  };
}
