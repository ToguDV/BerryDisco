import { openDatabaseAsync, type SQLiteDatabase } from 'expo-sqlite';

import type { DownloadStore } from '../domain/downloadPorts';
import {
  DOWNLOAD_STAGES,
  type DownloadRecord,
  type DownloadStage,
} from '../domain/downloadTask';

/**
 * The download rows in SQLite.
 *
 * One row per track, keyed by the server's track id — the cache is keyed by server ids and drops
 * what the server no longer returns (`ADR-0007`). The table lives in its **own** database file
 * (`berrydisco_downloads.db`, the constructor default below), not in the app's shared queue
 * database (`core/storage/appDatabase.ts`): that file is versioned by `user_version` migrations
 * for the upload/mutation queues, this one is created with `CREATE TABLE IF NOT EXISTS` and has
 * no migration ladder yet — changing this table's shape later needs one planned, not assumed.
 * It holds **metadata only**: the audio is a file under the document
 * directory, because "the filesystem is the payload, Postgres is the index" applies to the phone's
 * copy as much as to the server's library.
 *
 * Device-only: this host runs no Android emulator, so `TESTING.md` §8.4 names this driver's
 * round-trip as unproven rather than tested. The engine suites exercise the same port through
 * `MemoryDownloadStore`; `sqliteDownloadStore.test.ts` holds this class's own SQL to SQLite's
 * binding rules over a stand-in driver, which is what a Node host can prove about it.
 */

const TABLE = 'download_tracks';

/** Explicit column lists: no `SELECT *` (AGENTS §5). */
const COLUMNS = [
  'track_id',
  'album_id',
  'title',
  'artists_line',
  'album_title',
  'duration_ms',
  'disc_no',
  'track_no',
  'container',
  'stage',
  'size_bytes',
  'local_uri',
  'error_code',
  'completed_at',
  'last_played_at',
  'created_at',
  'updated_at',
] as const;

const COLUMN_LIST = COLUMNS.join(', ');
const PLACEHOLDERS = COLUMNS.map(() => '?').join(', ');
/**
 * The `DO UPDATE` half reads `excluded`, the row the `INSERT` proposed, instead of repeating
 * every value as a second list of placeholders. SQLite numbers each anonymous `?` sequentially
 * across the whole statement, so a second `?` list would have to be bound again; a caller that
 * binds only the `VALUES` list either fails the bind count or writes NULL into the `NOT NULL`
 * columns.
 */
const UPDATES = COLUMNS.filter((column) => column !== 'track_id')
  .map((column) => `${column} = excluded.${column}`)
  .join(', ');

type Row = {
  track_id: string;
  album_id: string;
  title: string;
  artists_line: string;
  album_title: string;
  duration_ms: number;
  disc_no: number;
  track_no: number;
  container: string;
  stage: string;
  size_bytes: number;
  local_uri: string | null;
  error_code: string | null;
  completed_at: number | null;
  last_played_at: number | null;
  created_at: number;
  updated_at: number;
};

export type SqliteDownloadStoreDeps = {
  databaseName?: string;
  /** Injected by a caller that already has a driver; the app opens its own file. */
  open?: () => Promise<SQLiteDatabase>;
};

export class SqliteDownloadStore implements DownloadStore {
  private readonly open: () => Promise<SQLiteDatabase>;
  private database: Promise<SQLiteDatabase> | null = null;

  constructor(deps: SqliteDownloadStoreDeps = {}) {
    const name = deps.databaseName ?? 'berrydisco_downloads.db';
    this.open = deps.open ?? (() => openDatabaseAsync(name));
  }

  private db(): Promise<SQLiteDatabase> {
    this.database ??= this.prepare();
    return this.database;
  }

  private async prepare(): Promise<SQLiteDatabase> {
    const database = await this.open();
    await database.execAsync(`
      CREATE TABLE IF NOT EXISTS download_tracks (
        track_id TEXT PRIMARY KEY NOT NULL,
        album_id TEXT NOT NULL,
        title TEXT NOT NULL,
        artists_line TEXT NOT NULL,
        album_title TEXT NOT NULL,
        duration_ms INTEGER NOT NULL,
        disc_no INTEGER NOT NULL,
        track_no INTEGER NOT NULL,
        container TEXT NOT NULL,
        stage TEXT NOT NULL,
        size_bytes INTEGER NOT NULL,
        local_uri TEXT,
        error_code TEXT,
        completed_at INTEGER,
        last_played_at INTEGER,
        created_at INTEGER NOT NULL,
        updated_at INTEGER NOT NULL
      );
      CREATE INDEX IF NOT EXISTS download_tracks_stage_created
        ON download_tracks (stage, created_at);
      CREATE INDEX IF NOT EXISTS download_tracks_album ON download_tracks (album_id);
    `);
    return database;
  }

  async all(): Promise<DownloadRecord[]> {
    const database = await this.db();
    const rows = await database.getAllAsync<Row>(
      `SELECT ${COLUMN_LIST} FROM ${TABLE} ORDER BY created_at ASC, track_id ASC`,
    );
    return rows.map(recordFromRow);
  }

  async get(trackId: string): Promise<DownloadRecord | null> {
    const database = await this.db();
    const row = await database.getFirstAsync<Row>(
      `SELECT ${COLUMN_LIST} FROM ${TABLE} WHERE track_id = ?`,
      trackId,
    );
    return row ? recordFromRow(row) : null;
  }

  async save(record: DownloadRecord): Promise<DownloadRecord> {
    const database = await this.db();
    await database.runAsync(
      `INSERT INTO ${TABLE} (${COLUMN_LIST}) VALUES (${PLACEHOLDERS})
       ON CONFLICT(track_id) DO UPDATE SET ${UPDATES}`,
      ...COLUMNS.map((column) => valueOf(record, column)),
    );
    return record;
  }

  async remove(trackId: string): Promise<void> {
    const database = await this.db();
    await database.runAsync(`DELETE FROM ${TABLE} WHERE track_id = ?`, trackId);
  }
}

function valueOf(record: DownloadRecord, column: (typeof COLUMNS)[number]): string | number | null {
  switch (column) {
    case 'track_id':
      return record.trackId;
    case 'album_id':
      return record.albumId;
    case 'title':
      return record.title;
    case 'artists_line':
      return record.artistsLine;
    case 'album_title':
      return record.albumTitle;
    case 'duration_ms':
      return record.durationMs;
    case 'disc_no':
      return record.discNo;
    case 'track_no':
      return record.trackNo;
    case 'container':
      return record.container;
    case 'stage':
      return record.stage;
    case 'size_bytes':
      return record.sizeBytes;
    case 'local_uri':
      return record.localUri;
    case 'error_code':
      return record.errorCode;
    case 'completed_at':
      return record.completedAt;
    case 'last_played_at':
      return record.lastPlayedAt;
    case 'created_at':
      return record.createdAt;
    case 'updated_at':
      return record.updatedAt;
  }
}

/** A stage read back from disk: an unknown value is `failed`, never a crash on boot. */
function stageOf(value: string): DownloadStage {
  const match = DOWNLOAD_STAGES.find((stage) => stage === value);
  return match ?? 'failed';
}

function recordFromRow(row: Row): DownloadRecord {
  return {
    trackId: row.track_id,
    albumId: row.album_id,
    title: row.title,
    artistsLine: row.artists_line,
    albumTitle: row.album_title,
    durationMs: row.duration_ms,
    discNo: row.disc_no,
    trackNo: row.track_no,
    container: row.container,
    stage: stageOf(row.stage),
    sizeBytes: row.size_bytes,
    localUri: row.local_uri,
    errorCode: row.error_code,
    completedAt: row.completed_at,
    lastPlayedAt: row.last_played_at,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}
