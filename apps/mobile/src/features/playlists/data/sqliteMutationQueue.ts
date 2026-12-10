import type { SQLiteDatabase } from 'expo-sqlite';

import { openAppDatabase } from '@/core/storage/appDatabase';

import type { MutationQueue, PlaylistMutation, QueuedMutation } from '../domain/mutations';

/** The second table in the app's one database (see `core/storage/appDatabase.ts`). */
const TABLE = 'playlist_mutations';

/** Explicit column list: no `SELECT *` (AGENTS §5). */
const COLUMNS = ['id', 'batch_key', 'operation', 'created_at'] as const;
const COLUMN_LIST = COLUMNS.join(', ');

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
 * One row per operation, one `INSERT` per edit, one `DELETE` per acknowledged batch. The database
 * lives in the app's own directory, so a queued playlist edit survives a process kill — which is
 * the whole point of the M3 exception in ADR-0007 — and the batch key is stored with the rows, so
 * the replay after a restart is the byte-identical request the server already knows.
 *
 * **Not exercised by this host's test suite** (no device, no `expo-sqlite` driver): the SQL below is
 * the shipping statement set, and the same contract is tested against `MemoryMutationQueue`.
 */
export class SqliteMutationQueue implements MutationQueue {
  static readonly table = TABLE;

  private readonly opener: () => Promise<SQLiteDatabase>;
  private opening: Promise<SQLiteDatabase> | null = null;

  constructor(deps: SqliteMutationQueueDeps = {}) {
    this.opener = () =>
      openAppDatabase(deps.databaseName ? { databaseName: deps.databaseName } : {});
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
    const open = await db.getFirstAsync<{ batch_key: string }>(
      `SELECT batch_key FROM ${TABLE} ORDER BY id DESC LIMIT 1`,
    );
    const batchKey = open?.batch_key ?? options.newKey();
    const result = await db.runAsync(
      `INSERT INTO ${TABLE} (batch_key, operation, created_at) VALUES (?, ?, ?)`,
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

  async acknowledge(batchKey: string): Promise<void> {
    const db = await this.db;
    await db.runAsync(`DELETE FROM ${TABLE} WHERE batch_key = ?`, [batchKey]);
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
