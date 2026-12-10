import { openDatabaseAsync, type SQLiteDatabase } from 'expo-sqlite';

/**
 * The app's one SQLite database, and the migrations for every durable queue in it.
 *
 * `ADR-0007` names `expo-sqlite` for the upload queue and, from M3, for the offline playlist
 * queue. Both are queues of *pending work* about one account, so they share one database file with
 * one `user_version`; two files would mean two migrations and two ways to be half-open.
 *
 * Migrations are idempotent (`CREATE TABLE IF NOT EXISTS`) and the version only moves forward, so
 * the two queues can open the file in either order — the upload sheet may be the first thing the
 * app touches, or the playlist replay may run at launch before any upload exists.
 *
 * **Not exercised by this host's test suite.** `expo-sqlite` needs the native module and this host
 * has no device or emulator (TESTING.md §8.4), so the SQL below is the shipping statement set and
 * each queue's rules are tested against its in-memory counterpart. Stated rather than implied.
 */
export const APP_DATABASE_NAME = 'berrydisco_uploads.db';

/** Every table the app owns, in creation order, plus the version that introduced it. */
const MIGRATIONS: { version: number; sql: string }[] = [
  {
    version: 1,
    sql: `
      CREATE TABLE IF NOT EXISTS upload_tasks (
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
      CREATE INDEX IF NOT EXISTS upload_tasks_stage_created ON upload_tasks (stage, created_at);
    `,
  },
  {
    version: 2,
    sql: `
      CREATE TABLE IF NOT EXISTS playlist_mutations (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        batch_key TEXT NOT NULL,
        operation TEXT NOT NULL,
        created_at INTEGER NOT NULL
      );
      CREATE INDEX IF NOT EXISTS playlist_mutations_batch ON playlist_mutations (batch_key, id);
    `,
  },
  {
    version: 3,
    sql: `
      ALTER TABLE playlist_mutations ADD COLUMN sealed INTEGER NOT NULL DEFAULT 0;
    `,
  },
];

export const APP_DATABASE_VERSION = MIGRATIONS.at(-1)?.version ?? 0;

export type AppDatabaseDeps = {
  /** Defaults to `APP_DATABASE_NAME` in the app's own database directory. */
  databaseName?: string;
  /** Injected by a caller that already has a driver; this host's tests have none. */
  open?: () => Promise<SQLiteDatabase>;
};

let cached: { name: string; promise: Promise<SQLiteDatabase> } | null = null;

/**
 * Opens (once per process) and migrates the app database.
 *
 * WAL so a chunk write does not block the read that paints a sheet, and `foreign_keys` on for the
 * tables that grow one later. The promise is cached so two features opening at launch share one
 * connection rather than racing two migrations.
 */
export function openAppDatabase(deps: AppDatabaseDeps = {}): Promise<SQLiteDatabase> {
  const name = deps.databaseName ?? APP_DATABASE_NAME;
  if (!deps.open && cached?.name === name) return cached.promise;
  const promise = (async () => {
    const db = deps.open ? await deps.open() : await openDatabaseAsync(name);
    await db.execAsync('PRAGMA journal_mode = WAL');
    const row = await db.getFirstAsync<{ user_version: number }>('PRAGMA user_version');
    const version = typeof row?.user_version === 'number' ? row.user_version : 0;
    for (const migration of MIGRATIONS) {
      if (version >= migration.version) continue;
      await db.execAsync(migration.sql);
      await db.execAsync(`PRAGMA user_version = ${migration.version}`);
    }
    return db;
  })();
  if (!deps.open) cached = { name, promise };
  return promise;
}

/** Test seam: forget the cached connection so a fresh open re-runs the migrations. */
export function resetAppDatabaseForTests(): void {
  cached = null;
}
