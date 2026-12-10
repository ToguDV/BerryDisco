/**
 * The migration runner, against a stand-in driver.
 *
 * `expo-sqlite`'s native round-trip is still a device check (`TESTING.md` §8.4) — nothing here
 * claims otherwise. What a Node host can prove is the sequence this file ships: the stand-in
 * below keeps the two SQLite behaviours the v3 step depends on (a second `ADD COLUMN sealed`
 * throws `duplicate column name`, and `PRAGMA user_version` only moves when its statement
 * runs), so the crash window between the `ALTER` and the version bump is reproducible here.
 * Before the `alreadyApplied` check, the "crashed at version 2" case below re-ran the `ALTER`
 * and threw — on every boot, for ever.
 */

import type { SQLiteDatabase } from 'expo-sqlite';

import { openDatabaseAsync } from 'expo-sqlite';

import {
  APP_DATABASE_VERSION,
  openAppDatabase,
  resetAppDatabaseForTests,
} from './appDatabase';

jest.mock('expo-sqlite', () => ({
  openDatabaseAsync: jest.fn(),
}));

type FakeState = {
  version: number;
  mutationColumns: string[];
  executed: string[];
};

/**
 * One database file, as the parts the migrations touch: the version counter, the columns of
 * `playlist_mutations`, and every statement in order. A second `open` over the same state is
 * the next process boot over the same file.
 */
function fakeDatabase(initial: Partial<FakeState> = {}) {
  const state: FakeState = {
    version: 0,
    mutationColumns: [],
    executed: [],
    ...initial,
  };

  const execAsync = async (sql: string): Promise<void> => {
    const statement = sql.trim().replace(/\s+/g, ' ');
    state.executed.push(statement);
    if (statement.startsWith('PRAGMA journal_mode')) return;
    const bump = /^PRAGMA user_version = (\d+)$/.exec(statement);
    if (bump) {
      state.version = Number(bump[1]);
      return;
    }
    if (statement.startsWith('CREATE TABLE IF NOT EXISTS playlist_mutations')) {
      if (state.mutationColumns.length === 0) {
        state.mutationColumns = ['id', 'batch_key', 'operation', 'created_at'];
      }
      return;
    }
    if (/^CREATE (TABLE|INDEX) IF NOT EXISTS/.test(statement)) return;
    if (statement === 'ALTER TABLE playlist_mutations ADD COLUMN sealed INTEGER NOT NULL DEFAULT 0;') {
      if (state.mutationColumns.includes('sealed')) {
        throw new Error('duplicate column name: sealed');
      }
      state.mutationColumns.push('sealed');
      return;
    }
    throw new Error(`unexpected statement: ${statement}`);
  };

  const getFirstAsync = async (sql: string): Promise<{ user_version: number } | null> => {
    if (!sql.trim().startsWith('PRAGMA user_version')) {
      throw new Error(`unexpected read: ${sql}`);
    }
    return { user_version: state.version };
  };

  const getAllAsync = async (sql: string): Promise<{ name: string }[]> => {
    if (sql.trim() !== 'PRAGMA table_info(playlist_mutations)') {
      throw new Error(`unexpected read: ${sql}`);
    }
    return state.mutationColumns.map((name) => ({ name }));
  };

  const database = { execAsync, getFirstAsync, getAllAsync } as unknown as SQLiteDatabase;
  return { state, database, open: async () => database };
}

const altersIn = (executed: readonly string[]): string[] =>
  executed.filter((statement) => statement.startsWith('ALTER TABLE'));

beforeEach(() => {
  resetAppDatabaseForTests();
  jest.mocked(openDatabaseAsync).mockReset();
});

afterEach(() => {
  resetAppDatabaseForTests();
});

describe('openAppDatabase migrations', () => {
  it('runs every step once on a fresh file and lands on the latest version', async () => {
    const fake = fakeDatabase();

    await openAppDatabase({ open: fake.open });

    expect(APP_DATABASE_VERSION).toBe(3);
    expect(fake.state.version).toBe(3);
    expect(fake.state.mutationColumns).toContain('sealed');
    expect(altersIn(fake.state.executed)).toHaveLength(1);
  });

  it('survives a process that died after the v3 ALTER but before the version bump', async () => {
    // The state the old code left behind: `sealed` is in, `user_version` is still 2, so the
    // next boot used to re-run the ALTER and throw `duplicate column name: sealed` for ever.
    const fake = fakeDatabase({
      version: 2,
      mutationColumns: ['id', 'batch_key', 'operation', 'created_at', 'sealed'],
    });

    await expect(openAppDatabase({ open: fake.open })).resolves.toBe(fake.database);

    expect(altersIn(fake.state.executed)).toEqual([]);
    expect(fake.state.version).toBe(3);
  });

  it('does not re-run any DDL on a file that is already current', async () => {
    const fake = fakeDatabase({
      version: 3,
      mutationColumns: ['id', 'batch_key', 'operation', 'created_at', 'sealed'],
    });

    await openAppDatabase({ open: fake.open });

    expect(fake.state.executed.some((statement) => statement.startsWith('CREATE'))).toBe(false);
    expect(altersIn(fake.state.executed)).toEqual([]);
    expect(fake.state.version).toBe(3);
  });

  it('does not cache a rejected open: the next caller retries instead of replaying the failure', async () => {
    const fake = fakeDatabase({ version: 3 });
    const opener = jest.mocked(openDatabaseAsync);
    opener.mockRejectedValueOnce(new Error('database is locked'));
    opener.mockResolvedValue(fake.database);

    await expect(openAppDatabase()).rejects.toThrow('database is locked');
    await expect(openAppDatabase()).resolves.toBe(fake.database);

    expect(opener).toHaveBeenCalledTimes(2);
  });
});
