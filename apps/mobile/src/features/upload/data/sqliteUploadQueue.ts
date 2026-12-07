import { openDatabaseAsync, type SQLiteDatabase } from 'expo-sqlite';

import {
  resetForRetry,
  withAcknowledgedChunk,
  type UploadQueueStore,
} from '../domain/uploadQueue';
import { rowFromTask, taskFromRow, type UploadRow } from '../domain/uploadRow';
import {
  contentTypeForFilename,
  isTerminalStage,
  UPLOAD_STAGES,
  type NewUpload,
  type UploadTask,
} from '../domain/uploadTask';

/** The one table. `received_chunks` is JSON because the writer is one row, not a join. */
const TABLE = 'upload_tasks';

const TERMINAL = UPLOAD_STAGES.filter(isTerminalStage);
const TERMINAL_PLACEHOLDERS = TERMINAL.map(() => '?').join(', ');

/** Explicit column lists: no `SELECT *` (AGENTS §5). */
const COLUMNS = [
  'id',
  'file_path',
  'filename',
  'size_bytes',
  'open_key',
  'stage',
  'sha256',
  'content_type',
  'upload_id',
  'chunk_size_bytes',
  'chunk_count',
  'received_chunks',
  'bytes_acknowledged',
  'import_id',
  'track_id',
  'error_code',
  'created_at',
  'updated_at',
] as const;

const COLUMN_LIST = COLUMNS.join(', ');

/** Every column except `id`: what an INSERT and an UPDATE write. */
const WRITABLE = COLUMNS.filter((column) => column !== 'id');

export type SqliteUploadQueueDeps = {
  /** Defaults to `berrydisco_uploads.db` in the app's own database directory. */
  databaseName?: string;
  /** Injected by a test that has a driver; this host has none (see the class comment). */
  open?: () => Promise<SQLiteDatabase>;
};

/**
 * The upload queue in SQLite.
 *
 * One row per file, one UPDATE per acknowledged chunk. The database file lives in the app's own
 * directory, so nothing about a queued upload depends on a process being alive: a kill loses at
 * most the chunk that was in flight, and the resume path re-reads the truth from the server
 * anyway.
 *
 * **Not exercised by this host's test suite.** `expo-sqlite` needs the native module, and Jest
 * runs in Node without a device or an SQLite driver; the resume rules are tested against
 * `MemoryUploadQueue` (the same contract, one instance surviving an engine restart) and the
 * row↔task mapping is tested as pure functions. The SQL below is the shipping statement set and
 * has to be verified on a device or emulator — stated in the port report rather than implied.
 *
 * Schema version 1. WAL so a write does not block the read that paints the sheet, an index on
 * `(stage, created_at)` for the one query that matters on launch ("what is still open, oldest
 * first"), epoch-ms timestamps and a JSON array for the acknowledged indexes.
 */
export class SqliteUploadQueue implements UploadQueueStore {
  static readonly schemaVersion = 1;
  static readonly table = TABLE;

  private readonly databaseName: string;
  private readonly opener: () => Promise<SQLiteDatabase>;
  private opening: Promise<SQLiteDatabase> | null = null;
  private database: SQLiteDatabase | null = null;

  constructor(deps: SqliteUploadQueueDeps = {}) {
    this.databaseName = deps.databaseName ?? 'berrydisco_uploads.db';
    this.opener = deps.open ?? (() => openDatabaseAsync(this.databaseName));
  }

  private get db(): Promise<SQLiteDatabase> {
    this.opening ??= this.openDatabase();
    return this.opening;
  }

  private async openDatabase(): Promise<SQLiteDatabase> {
    const db = await this.opener();
    await db.execAsync('PRAGMA journal_mode = WAL');
    const row = await db.getFirstAsync<{ user_version: number }>('PRAGMA user_version');
    const version = typeof row?.user_version === 'number' ? row.user_version : 0;
    if (version < SqliteUploadQueue.schemaVersion) {
      await db.execAsync(`
        CREATE TABLE IF NOT EXISTS ${TABLE} (
          id INTEGER PRIMARY KEY AUTOINCREMENT,
          file_path TEXT NOT NULL,
          filename TEXT NOT NULL,
          size_bytes INTEGER NOT NULL,
          open_key TEXT NOT NULL,
          stage TEXT NOT NULL,
          sha256 TEXT,
          content_type TEXT,
          upload_id TEXT,
          chunk_size_bytes INTEGER,
          chunk_count INTEGER,
          received_chunks TEXT NOT NULL DEFAULT '[]',
          bytes_acknowledged INTEGER NOT NULL DEFAULT 0,
          import_id TEXT,
          track_id TEXT,
          error_code TEXT,
          created_at INTEGER NOT NULL,
          updated_at INTEGER NOT NULL
        );
        CREATE INDEX IF NOT EXISTS ${TABLE}_stage_created ON ${TABLE} (stage, created_at);
        PRAGMA user_version = ${SqliteUploadQueue.schemaVersion};
      `);
    }
    this.database = db;
    return db;
  }

  async enqueue(upload: NewUpload, options: { openKey: string; now: number }): Promise<UploadTask> {
    const db = await this.db;
    const existing = await db.getFirstAsync<UploadRow>(
      `SELECT ${COLUMN_LIST} FROM ${TABLE}
        WHERE file_path = ? AND stage NOT IN (${TERMINAL_PLACEHOLDERS})
        ORDER BY created_at ASC, id ASC LIMIT 1`,
      [upload.filePath, ...TERMINAL],
    );
    if (existing) return taskFromRow(existing);

    const task: UploadTask = {
      localId: 0,
      filePath: upload.filePath,
      filename: upload.filename,
      sizeBytes: upload.sizeBytes,
      openKey: options.openKey,
      stage: 'queued',
      createdAt: options.now,
      updatedAt: options.now,
      sha256: null,
      contentType: upload.contentType ?? contentTypeForFilename(upload.filename),
      uploadId: null,
      chunkSizeBytes: null,
      chunkCount: null,
      receivedChunks: [],
      bytesAcknowledged: 0,
      importId: null,
      trackId: null,
      errorCode: null,
    };
    const row = rowFromTask(task);
    const result = await db.runAsync(
      `INSERT INTO ${TABLE} (${WRITABLE.join(', ')}) VALUES (${WRITABLE.map(() => '?').join(', ')})`,
      WRITABLE.map((column) => row[column]),
    );
    return { ...task, localId: result.lastInsertRowId };
  }

  async all(): Promise<UploadTask[]> {
    const db = await this.db;
    const rows = await db.getAllAsync<UploadRow>(
      `SELECT ${COLUMN_LIST} FROM ${TABLE} ORDER BY created_at ASC, id ASC`,
    );
    return rows.map(taskFromRow);
  }

  async pending(): Promise<UploadTask[]> {
    const db = await this.db;
    const rows = await db.getAllAsync<UploadRow>(
      `SELECT ${COLUMN_LIST} FROM ${TABLE}
        WHERE stage NOT IN (${TERMINAL_PLACEHOLDERS})
        ORDER BY created_at ASC, id ASC`,
      [...TERMINAL],
    );
    return rows.map(taskFromRow);
  }

  async save(task: UploadTask, options: { now: number }): Promise<UploadTask> {
    const updated = { ...task, updatedAt: options.now };
    const db = await this.db;
    const row = rowFromTask(updated);
    await db.runAsync(
      `UPDATE ${TABLE} SET ${WRITABLE.map((column) => `${column} = ?`).join(', ')} WHERE id = ?`,
      [...WRITABLE.map((column) => row[column]), task.localId],
    );
    return updated;
  }

  async saveChunk(input: {
    task: UploadTask;
    index: number;
    chunkLength: number;
    receivedChunks: readonly number[];
    now: number;
  }): Promise<UploadTask> {
    const updated = withAcknowledgedChunk(input);
    const db = await this.db;
    // The index and the byte count move in one statement, so a kill cannot leave a row that
    // claims a chunk it never stored.
    await db.runAsync(
      `UPDATE ${TABLE}
          SET received_chunks = ?, bytes_acknowledged = ?, stage = ?, updated_at = ?
        WHERE id = ?`,
      [
        JSON.stringify(updated.receivedChunks),
        updated.bytesAcknowledged,
        updated.stage,
        updated.updatedAt,
        updated.localId,
      ],
    );
    return updated;
  }

  async reset(task: UploadTask, options: { now: number }): Promise<UploadTask> {
    const updated = resetForRetry(task, options.now);
    const db = await this.db;
    const row = rowFromTask(updated);
    await db.runAsync(
      `UPDATE ${TABLE} SET ${WRITABLE.map((column) => `${column} = ?`).join(', ')} WHERE id = ?`,
      [...WRITABLE.map((column) => row[column]), task.localId],
    );
    return updated;
  }

  async remove(localId: number): Promise<void> {
    const db = await this.db;
    await db.runAsync(`DELETE FROM ${TABLE} WHERE id = ?`, [localId]);
  }

  /** Closes the handle. The app never calls it; a device test may. */
  async close(): Promise<void> {
    await this.database?.closeAsync();
    this.database = null;
    this.opening = null;
  }
}
