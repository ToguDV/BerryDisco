/**
 * The migration runner against real Postgres: order, exactly-once application, the advisory
 * lock that serialises concurrent boots, and the two fail-open defects the 2026-12-10 audit
 * found (a `*.sql` file whose name does not match was skipped silently; an empty file was
 * never recorded, so `assertSchemaCurrent` waited sixty seconds and refused to boot).
 *
 * The suite owns a dedicated database rather than sharing `berrydisco_test`: every test needs a
 * schemaless database (`DROP SCHEMA public CASCADE`) and the shared one has other suites' data.
 */
import { copyFile, mkdtemp, readdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { createSql, type Sql } from './client.js';
import { assertSchemaCurrent, listMigrations, migrate } from './migrate.js';

const TEST_DATABASE_URL =
  process.env.TEST_DATABASE_URL ??
  process.env.DATABASE_URL ??
  'postgres://berrydisco:test@localhost:55432/berrydisco_test';

const MIGRATION_TEST_DATABASE = 'berrydisco_migrate_test';

/** The real migration directory: `packages/db/migrations` one level above `src/`. */
const MIGRATIONS_DIR = fileURLToPath(new URL('../migrations/', import.meta.url));

let sql: Sql;

function databaseUrl(name: string): string {
  const url = new URL(TEST_DATABASE_URL);
  url.pathname = `/${name}`;
  return url.toString();
}

const TEST_URL = databaseUrl(MIGRATION_TEST_DATABASE);

function pool(applicationName: string): Sql {
  return createSql(TEST_URL, { max: 1, applicationName });
}

async function ensureDatabase(): Promise<void> {
  const admin = createSql(databaseUrl('postgres'), { max: 1, applicationName: 'berrydisco-tests' });
  try {
    const existing = await admin<{ exists: boolean }[]>`
      SELECT EXISTS (SELECT 1 FROM pg_database WHERE datname = ${MIGRATION_TEST_DATABASE}) AS exists
    `;
    if (!existing[0]?.exists) {
      await admin.unsafe(`CREATE DATABASE ${MIGRATION_TEST_DATABASE}`);
    }
  } finally {
    await admin.end({ timeout: 5 });
  }
}

/** A schemaless database: `schema_migrations` and every table are gone. */
async function resetSchema(): Promise<void> {
  await sql.unsafe('DROP SCHEMA IF EXISTS public CASCADE');
  await sql.unsafe('CREATE SCHEMA public');
}

async function scratchMigrations(extra: Record<string, string> = {}): Promise<string> {
  const dir = await mkdtemp(join(tmpdir(), 'berrydisco-migrations-'));
  for (const name of await readdir(MIGRATIONS_DIR)) {
    if (name.endsWith('.sql')) await copyFile(join(MIGRATIONS_DIR, name), join(dir, name));
  }
  for (const [name, body] of Object.entries(extra)) {
    await writeFile(join(dir, name), body);
  }
  return dir;
}

function deferred(): { promise: Promise<void>; resolve: () => void } {
  let resolve!: () => void;
  const promise = new Promise<void>((done) => {
    resolve = done;
  });
  return { promise, resolve };
}

const scratchDirs: string[] = [];

beforeAll(async () => {
  await ensureDatabase();
  sql = createSql(TEST_URL, { max: 2, applicationName: 'berrydisco-migrate-tests' });
});

beforeEach(async () => {
  await resetSchema();
});

afterAll(async () => {
  for (const dir of scratchDirs) await rm(dir, { recursive: true, force: true });
  await sql.end({ timeout: 5 });
});

describe('migrate', () => {
  it('applies every migration once, in lexicographic order, and a second run is a no-op', async () => {
    const expected = await listMigrations(MIGRATIONS_DIR);
    const applied = await migrate(sql, MIGRATIONS_DIR);

    expect(applied).toEqual(expected);
    // The triple `0006` prefix is intentional and ordered by full filename.
    expect(applied.filter((name) => name.startsWith('0006_'))).toEqual([
      '0006_playback_position.sql',
      '0006_search_tuning.sql',
      '0006_track_features.sql',
    ]);

    const rows = await sql<{ name: string }[]>`
      SELECT name FROM schema_migrations ORDER BY name
    `;
    expect(rows.map((row) => row.name)).toEqual(expected);
    expect(await migrate(sql, MIGRATIONS_DIR)).toEqual([]);
  });

  it('creates schema_migrations only after taking the advisory lock', async () => {
    const locker = pool('berrydisco-migrate-locker');
    const runner = pool('berrydisco-migrate-runner');
    const observer = pool('berrydisco-migrate-observer');
    const held = deferred();
    const release = deferred();

    const holding = locker.begin(async (tx) => {
      await tx`SELECT pg_advisory_xact_lock(hashtext('berrydisco.migrations'))`;
      held.resolve();
      await release.promise;
    });
    await held.promise;

    let createdWhileLocked: boolean | undefined;
    let running: Promise<string[]> | undefined;
    try {
      running = migrate(runner, MIGRATIONS_DIR);
      // The unfixed runner issued CREATE TABLE before it queued on the lock, so half a second
      // was enough for the registry to exist while another session still held the lock.
      await new Promise((resolve) => setTimeout(resolve, 500));
      const rows = await observer<{ created: boolean }[]>`
        SELECT to_regclass('public.schema_migrations') IS NOT NULL AS created
      `;
      createdWhileLocked = rows[0]?.created;
    } finally {
      release.resolve();
      await holding;
    }

    expect(createdWhileLocked).toBe(false);
    expect((await running!).length).toBeGreaterThan(0);
    expect(await migrate(runner, MIGRATIONS_DIR)).toEqual([]);
  });

  it('applies one pending migration exactly once when several processes race', async () => {
    const dir = await scratchMigrations({
      // A plain CREATE TABLE, deliberately without IF NOT EXISTS: a second application throws.
      '0998_probe.sql': 'CREATE TABLE migrate_probe (x integer);\n',
    });
    scratchDirs.push(dir);

    await migrate(sql, dir);
    await sql`DELETE FROM schema_migrations WHERE name = '0998_probe.sql'`;
    await sql.unsafe('DROP TABLE migrate_probe');

    const clients = [1, 2, 3, 4].map((n) => pool(`berrydisco-migrate-race-${n}`));
    const results = await Promise.allSettled(clients.map((client) => migrate(client, dir)));
    await Promise.all(clients.map((client) => client.end({ timeout: 5 })));

    expect(results.map((result) => (result.status === 'rejected' ? String(result.reason) : 'ok')))
      .toEqual(['ok', 'ok', 'ok', 'ok']);
    const appliedProbe = results
      .flatMap((result) => (result.status === 'fulfilled' ? result.value : []))
      .filter((name) => name === '0998_probe.sql');
    expect(appliedProbe).toHaveLength(1);

    const rows = await sql<{ exists: boolean }[]>`
      SELECT to_regclass('public.migrate_probe') IS NOT NULL AS exists
    `;
    expect(rows[0]?.exists).toBe(true);
  });

  it('fails closed on a *.sql file whose name does not match', async () => {
    const dir = await scratchMigrations({ '0999_camelCase.sql': 'CREATE TABLE silent (x int);\n' });
    scratchDirs.push(dir);

    await expect(listMigrations(dir)).rejects.toThrow(/NNNN_lower_snake_case.*0999_camelCase\.sql/);
    await expect(migrate(sql, dir)).rejects.toThrow(/NNNN_lower_snake_case/);
    await expect(assertSchemaCurrent(sql, dir)).rejects.toThrow(/NNNN_lower_snake_case/);
  });

  it('waits through a migration another process applies, instead of refusing to boot', async () => {
    const dir = await scratchMigrations({
      '0997_late.sql': 'CREATE TABLE migrate_late (x integer);\n',
    });
    scratchDirs.push(dir);

    // The API applies it ~30 ms in; the worker is already waiting on the boot window.
    const applying = (async () => {
      await new Promise((resolve) => setTimeout(resolve, 30));
      await migrate(sql, dir);
    })();
    await expect(
      assertSchemaCurrent(sql, dir, { attempts: 100, delayMs: 25 }),
    ).resolves.toBeUndefined();
    await applying;
    const rows = await sql<{ exists: boolean }[]>`
      SELECT to_regclass('public.migrate_late') IS NOT NULL AS exists
    `;
    expect(rows[0]?.exists).toBe(true);
  });

  it('refuses to boot after the window and names every pending file', async () => {
    const dir = await scratchMigrations({
      '0996_first.sql': 'CREATE TABLE migrate_first (x integer);\n',
      '0996_second.sql': 'CREATE TABLE migrate_second (x integer);\n',
    });
    scratchDirs.push(dir);

    // The clock is injected so the refusal costs milliseconds: the production budget is 30 x 2 s.
    // The scratch dir carries the real migrations too, so only the two names are asserted.
    let refusal: Error | null = null;
    try {
      await assertSchemaCurrent(sql, dir, { attempts: 2, delayMs: 5 });
    } catch (error) {
      refusal = error as Error;
    }
    expect(refusal).not.toBeNull();
    expect(refusal!.message).toMatch(/Database schema is behind by/);
    expect(refusal!.message).toMatch(/0996_first\.sql/);
    expect(refusal!.message).toMatch(/0996_second\.sql/);

    // Once applied, the same call returns without waiting a full window.
    await migrate(sql, dir);
    await expect(
      assertSchemaCurrent(sql, dir, { attempts: 1, delayMs: 1 }),
    ).resolves.toBeUndefined();
  });

  it('refuses to boot when the database carries a migration the binary does not ship', async () => {
    // A database migrated by a newer image: a row this binary does not know. DEPLOYMENT §8.2,
    // ARCHITECTURE §10 and OBSERVABILITY §5 all promise the worker refuses to start here; the
    // check only ever looked at the missing (behind) direction.
    await migrate(sql, MIGRATIONS_DIR);
    await sql`INSERT INTO schema_migrations (name) VALUES ('0990_from_a_newer_image.sql')`;
    try {
      await expect(
        assertSchemaCurrent(sql, MIGRATIONS_DIR, { attempts: 1, delayMs: 1 }),
      ).rejects.toThrow(/ahead/i);
    } finally {
      await sql`DELETE FROM schema_migrations WHERE name = '0990_from_a_newer_image.sql'`;
    }
  });

  it('records an empty migration so assertSchemaCurrent converges', async () => {
    const dir = await scratchMigrations({ '0999_empty.sql': '' });
    scratchDirs.push(dir);

    const applied = await migrate(sql, dir);
    expect(applied).toContain('0999_empty.sql');
    const rows = await sql<{ name: string }[]>`
      SELECT name FROM schema_migrations WHERE name = '0999_empty.sql'
    `;
    expect(rows).toHaveLength(1);

    await expect(assertSchemaCurrent(sql, dir)).resolves.toBeUndefined();
    expect(await migrate(sql, dir)).toEqual([]);
  });

  it('leaves play_events with the indexes the resume and stats queries use (0007)', async () => {
    await migrate(sql, MIGRATIONS_DIR);
    const rows = await sql<{ indexname: string; indexdef: string }[]>`
      SELECT indexname, indexdef FROM pg_indexes
      WHERE schemaname = 'public' AND tablename = 'play_events'
    `;
    const definitions = new Map(
      rows.map((row) => [row.indexname, row.indexdef.replace(/\s+/g, ' ')]),
    );

    expect(definitions.get('play_events_device_track_started_idx')).toContain(
      '(device_id, track_id, started_at DESC, received_at DESC, id DESC)',
    );
    expect(definitions.get('play_events_started_idx')).toContain('(started_at)');
    expect(definitions.has('play_events_device_started_idx')).toBe(false);
  });
});
