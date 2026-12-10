/**
 * The `download_tracks` statements, executed.
 *
 * `expo-sqlite` cannot load under Jest on this host — `openDatabaseAsync` builds a
 * `NativeDatabase`, which does not exist outside a native runtime — so the real driver round-trip
 * stays a device check (`docs/qa/TESTING.md` §8.4). What this file can prove here is the SQL the
 * store ships: the stand-in driver below binds parameters the way SQLite does. Every anonymous
 * `?` is numbered in writing order, a call that binds fewer values than the statement has
 * placeholders is rejected instead of writing NULLs, and `ON CONFLICT(track_id) DO UPDATE SET`
 * applies the proposed row over the stored one. An upsert that binds half a statement, or that
 * forgets to copy the values into the update, therefore fails here rather than on a phone.
 */

import type { SQLiteDatabase } from 'expo-sqlite';

import { makeReady, makeRecord } from '../domain/downloadFixtures';
import { SqliteDownloadStore } from './sqliteDownloadStore';

type Stored = Record<string, string | number | null>;

const TABLE = 'download_tracks';
const KEY = 'track_id';

function placeholders(sql: string): number {
  return sql.split('?').length - 1;
}

function literal(expression: string): string | number | null {
  const text = expression.trim();
  if (/^null$/i.test(text)) return null;
  if (/^-?\d+(\.\d+)?$/.test(text)) return Number(text);
  const quoted = /^'(.*)'$/.exec(text);
  return quoted ? (quoted[1] ?? '') : text;
}

/**
 * A driver that behaves like SQLite for the four statements this store writes, and refuses
 * anything else, so a rewrite of the SQL has to come past this file.
 */
function strictDriver() {
  const rows = new Map<string, Stored>();
  const notNull = new Set<string>();

  const bind = (sql: string, params: readonly unknown[]): void => {
    const expected = placeholders(sql);
    if (expected !== params.length) {
      throw new Error(
        `bind count mismatch: the statement has ${expected} placeholders, the call passes ${params.length}`,
      );
    }
  };

  const createTable = (sql: string): void => {
    const body = /CREATE TABLE IF NOT EXISTS \w+ \(([\s\S]*?)\n\s*\);/.exec(sql)?.[1] ?? '';
    for (const line of body.split('\n')) {
      const column = /^\s*(\w+)\s+\w+([^,]*)/.exec(line);
      if (column?.[1] && column[2]?.includes('NOT NULL')) notNull.add(column[1]);
    }
  };

  const runAsync = async (sql: string, ...params: unknown[]): Promise<void> => {
    bind(sql, params);
    const statement = sql.trim().replace(/\s+/g, ' ');
    if (statement.startsWith('DELETE FROM')) {
      rows.delete(String(params[0]));
      return;
    }
    const insert =
      /^INSERT INTO (\w+) \(([^)]+)\) VALUES \(([^)]+)\)(?: ON CONFLICT\((\w+)\) DO UPDATE SET (.+))?$/.exec(
        statement,
      );
    if (!insert) throw new Error(`the download store writes a statement this driver does not model: ${statement}`);
    const [, , columnList = '', valuesList = '', , setList] = insert;

    let next = 0;
    const takeValue = (): string | number | null => {
      const value = params[next];
      next += 1;
      if (value === undefined) throw new Error('bind count mismatch: a placeholder had no value');
      return value as string | number | null;
    };

    const columns = columnList.split(',').map((column) => column.trim());
    const proposed: Stored = {};
    columns.forEach((column, index) => {
      const expression = valuesList.split(',')[index]?.trim() ?? '';
      proposed[column] = expression === '?' ? takeValue() : literal(expression);
    });

    const key = String(proposed[KEY]);
    const stored: Stored = { ...(rows.get(key) ?? proposed) };
    for (const assignment of (setList ?? '').split(',')) {
      if (!assignment.trim()) continue;
      const [column = '', expression = ''] = assignment.split('=').map((part) => part.trim());
      stored[column] =
        expression === '?'
          ? takeValue()
          : expression.startsWith('excluded.')
            ? (proposed[expression.slice('excluded.'.length)] ?? null)
            : literal(expression);
    }

    for (const column of notNull) {
      if (stored[column] === null || stored[column] === undefined) {
        throw new Error(`NOT NULL constraint failed: ${TABLE}.${column}`);
      }
    }
    rows.set(key, stored);
  };

  const rowsSorted = (): Stored[] =>
    [...rows.values()].sort(
      (left, right) =>
        Number(left.created_at) - Number(right.created_at) ||
        String(left[KEY]).localeCompare(String(right[KEY])),
    );

  const getAllAsync = async (sql: string, ...params: unknown[]): Promise<Stored[]> => {
    bind(sql, params);
    return rowsSorted().map((row) => ({ ...row }));
  };

  const getFirstAsync = async (sql: string, ...params: unknown[]): Promise<Stored | null> => {
    bind(sql, params);
    const row = rows.get(String(params[0]));
    return row ? { ...row } : null;
  };

  const execAsync = async (sql: string): Promise<void> => {
    createTable(sql);
  };

  return { execAsync, runAsync, getAllAsync, getFirstAsync };
}

/**
 * The store only touches the four methods above; the cast keeps the double out of the native
 * `SQLiteDatabase` surface, which nothing in this layer uses.
 */
function opener(): () => Promise<SQLiteDatabase> {
  const driver = strictDriver();
  return async () => driver as unknown as SQLiteDatabase;
}

describe('SqliteDownloadStore', () => {
  it('stores a row and reads it back unchanged', async () => {
    const store = new SqliteDownloadStore({ open: opener() });
    const queued = makeRecord({ trackId: 't1', stage: 'queued' });

    await store.save(queued);

    expect(await store.get('t1')).toEqual(queued);
    expect(await store.all()).toEqual([queued]);
  });

  it('updates the same track_id in place when the row moves on', async () => {
    const store = new SqliteDownloadStore({ open: opener() });
    const queued = makeRecord({
      trackId: 't1',
      stage: 'queued',
      title: 'Xtal',
      artistsLine: 'Aphex Twin',
      sizeBytes: 0,
      localUri: null,
      completedAt: null,
      createdAt: 1_000,
      updatedAt: 1_000,
    });
    await store.save(queued);

    const ready = makeReady({ trackId: 't1', title: 'Xtal (Remastered)', createdAt: 1_000 });
    await store.save(ready);

    // One row per track, and every column the second save carried is the stored one: the
    // `DO UPDATE` half must see the proposed values, not a row of NULLs.
    expect(await store.all()).toHaveLength(1);
    const stored = await store.get('t1');
    expect(stored).toEqual(ready);
    expect(stored).toMatchObject({
      stage: 'ready',
      title: 'Xtal (Remastered)',
      artistsLine: 'Aphex Twin',
      localUri: 'file:///downloads/t1.flac',
      sizeBytes: 40_000_000,
    });
  });

  it('lists rows oldest first and drops a row on remove', async () => {
    const store = new SqliteDownloadStore({ open: opener() });
    await store.save(makeRecord({ trackId: 'newer', createdAt: 2_000 }));
    await store.save(makeRecord({ trackId: 'older', createdAt: 1_000 }));

    expect((await store.all()).map((row) => row.trackId)).toEqual(['older', 'newer']);

    await store.remove('older');

    expect(await store.get('older')).toBeNull();
    expect((await store.all()).map((row) => row.trackId)).toEqual(['newer']);
  });
});
