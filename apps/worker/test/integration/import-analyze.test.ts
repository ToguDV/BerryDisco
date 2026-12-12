/**
 * A16: a real `import.scan` ANALYZEs each bulk table exactly once when it imports a row,
 * and issues no ANALYZE on a no-op rescan. The recording wrapper delegates every statement
 * to the live test database; only `unsafe` calls (the ANALYZE path) are captured.
 */
import { copyFile, mkdir, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import type { Sql } from '@berrydisco/db';
import {
  fixture,
  makeTestConfig,
  openTestDatabase,
  resetDatabase,
  seedAdmin,
} from '@berrydisco/test-utils';
import { BULK_TABLES, scanLibrary, type WorkerContext } from '../../src/import.js';

const silentLogger = { info: () => undefined, warn: () => undefined, error: () => undefined };
const AUDIO = '01-test-track.flac';

let sql: Sql;
let ctx: WorkerContext;
let cleanupDataDir: () => Promise<void>;
const statements: string[] = [];

function recordingSql(real: Sql): Sql {
  const wrapped = ((strings: TemplateStringsArray, ...values: unknown[]) =>
    (real as unknown as (...args: unknown[]) => unknown)(strings, ...values)) as unknown as Sql;
  return new Proxy(wrapped, {
    get(target, prop, receiver) {
      if (prop === 'unsafe') {
        return async (query: string, ...args: unknown[]) => {
          statements.push(query);
          return (real.unsafe as (...a: unknown[]) => unknown)(query, ...args);
        };
      }
      const value = Reflect.get(real, prop, receiver);
      return typeof value === 'function' ? value.bind(real) : value;
    },
    apply(_target, _thisArg, args) {
      return (real as unknown as (...a: unknown[]) => unknown)(...args);
    },
  }) as Sql;
}

beforeAll(async () => {
  const testConfig = await makeTestConfig();
  cleanupDataDir = testConfig.cleanup;
  sql = await openTestDatabase();
  ctx = {
    sql: recordingSql(sql),
    config: testConfig.config,
    libraryRoot: join(testConfig.dataDir, 'library'),
    derivedRoot: join(testConfig.dataDir, 'derived'),
    inboxRoot: join(testConfig.dataDir, 'inbox'),
    logger: silentLogger,
  };
  await mkdir(ctx.libraryRoot, { recursive: true });
});

afterAll(async () => {
  await sql.end({ timeout: 5 });
  await cleanupDataDir();
});

beforeEach(async () => {
  await resetDatabase(sql);
  await seedAdmin(sql, ctx.config);
  await rm(ctx.libraryRoot, { recursive: true, force: true });
  await mkdir(ctx.libraryRoot, { recursive: true });
  statements.length = 0;
});

describe('import.scan ANALYZE (A16)', () => {
  it('ANALYZEs each bulk table once on a real scan and not on a no-op rescan', async () => {
    await copyFile(fixture(AUDIO), join(ctx.libraryRoot, AUDIO));

    const first = await scanLibrary(ctx);
    expect(first.imported).toBe(1);
    expect(statements).toEqual(BULK_TABLES.map((table) => `ANALYZE ${table}`));

    statements.length = 0;
    const second = await scanLibrary(ctx);
    expect(second).toMatchObject({ imported: 0, skipped: 1, removed: 0 });
    expect(statements).toEqual([]);
  });
});
