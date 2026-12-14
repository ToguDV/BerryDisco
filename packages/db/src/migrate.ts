import { readdir, readFile } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { Sql } from './client.js';

const MIGRATION_RE = /^\d{4}_[a-z0-9_]+\.sql$/;

function moduleDir(): string {
  return dirname(fileURLToPath(import.meta.url));
}

export function findMigrationsDir(): string {
  if (process.env.MIGRATIONS_DIR) return resolve(process.env.MIGRATIONS_DIR);

  const candidates = [
    join(process.cwd(), 'migrations'),
    join(process.cwd(), 'packages/db/migrations'),
    join(moduleDir(), '..', 'migrations'),
    join(moduleDir(), '..', '..', 'migrations'),
  ];
  for (const candidate of candidates) {
    if (existsSync(candidate)) return resolve(candidate);
  }
  throw new Error(
    `Migrations directory not found. Set MIGRATIONS_DIR. Looked in: ${candidates.join(', ')}`,
  );
}

/**
 * The migration files in application order. A numeric prefix may repeat — `0006` does, three times
 * (`playback_position`, `search_tuning`, `track_features`, all landed 2026-12-10) — and that is not a
 * collision: `schema_migrations` is keyed by filename and this sort is lexicographic, so a shared
 * prefix is ordered by name, and all three are additive. A `*.sql` file whose name does not match
 * `NNNN_words.sql` fails the run instead of being skipped: skipping it applies nothing, records
 * nothing and leaves `assertSchemaCurrent` happy, which is silent drift rather than an error.
 */
export async function listMigrations(dir = findMigrationsDir()): Promise<string[]> {
  const entries = await readdir(dir);
  const files: string[] = [];
  const rejected: string[] = [];
  for (const name of entries) {
    if (!name.endsWith('.sql')) continue;
    if (MIGRATION_RE.test(name)) files.push(name);
    else rejected.push(name);
  }
  if (rejected.length > 0) {
    throw new Error(
      `Migration files must be named NNNN_lower_snake_case.sql; refusing to skip ${rejected.sort().join(', ')}`,
    );
  }
  return files.sort();
}

/**
 * Applies pending migrations under a Postgres advisory lock. Safe to call from
 * every process at boot; the API and the worker race, one wins, the other waits.
 *
 * Everything, including the `schema_migrations` table itself, happens inside the
 * one transaction that holds `pg_advisory_xact_lock`: `CREATE TABLE IF NOT EXISTS`
 * is not atomic against a concurrent creator (the loser fails on the `pg_type`
 * unique index), so creating the registry outside the lock turned a boot race into
 * a crashed process. Each file runs inside that transaction too, which is why no
 * migration may contain `CREATE INDEX CONCURRENTLY` or `VACUUM` (PostgreSQL refuses
 * both inside a transaction block), and why a long backfill blocks boot.
 */
export async function migrate(sql: Sql, dir = findMigrationsDir()): Promise<string[]> {
  const files = await listMigrations(dir);
  const applied: string[] = [];

  await sql.begin(async (tx) => {
    await tx`SELECT pg_advisory_xact_lock(hashtext('berrydisco.migrations'))`;
    await tx`CREATE TABLE IF NOT EXISTS schema_migrations (
      name text PRIMARY KEY,
      applied_at timestamptz NOT NULL DEFAULT now()
    )`;
    const rows = await tx<{ name: string }[]>`SELECT name FROM schema_migrations`;
    const done = new Set(rows.map((row) => row.name));

    for (const file of files) {
      if (done.has(file)) continue;
      const text = await readFile(join(dir, file), 'utf8');
      // An empty file is a legal placeholder and is recorded; an empty file that is skipped
      // without a row makes `assertSchemaCurrent` wait sixty seconds and then refuse to boot,
      // because the file is listed here and never found in the registry.
      if (text.trim()) await tx.unsafe(text);
      await tx`INSERT INTO schema_migrations (name) VALUES (${file})`;
      applied.push(file);
    }
  });

  return applied;
}

export interface SchemaCurrentOptions {
  /** Polls before giving up. 30 × 2 s is the documented 60 s boot window. */
  attempts?: number;
  /** Poll interval. A test shortens both so the refusal path costs milliseconds. */
  delayMs?: number;
}

/**
 * The worker must not run against a schema that has not been migrated yet, nor
 * against one a newer image has already moved ahead of it: the first direction
 * writes half-formed rows, the second writes rows an old binary cannot reason
 * about. It waits briefly for the behind case, then fails with an actionable
 * message instead of booting; the ahead case fails immediately, because waiting
 * cannot fix it.
 */
export async function assertSchemaCurrent(
  sql: Sql,
  dir = findMigrationsDir(),
  options: SchemaCurrentOptions = {},
): Promise<void> {
  const attempts = options.attempts ?? 30;
  const delayMs = options.delayMs ?? 2_000;
  const expected = await listMigrations(dir);
  const known = new Set(expected);
  let missing: string[] = [];
  for (let attempt = 0; attempt < attempts; attempt += 1) {
    const rows = await sql<{ name: string }[]>`
      SELECT name FROM schema_migrations
    `.catch(() => [] as { name: string }[]);
    const done = new Set(rows.map((row) => row.name));
    // DEPLOYMENT §8.2, ARCHITECTURE §10, OBSERVABILITY §5: the worker refuses to
    // start when the schema is ahead of its binary. A row this binary does not
    // ship is exactly that — a database migrated by a newer image.
    const ahead = [...done].filter((name) => !known.has(name)).sort();
    if (ahead.length > 0) {
      throw new Error(
        `Database schema is ahead of this binary by: ${ahead.join(', ')}. ` +
          'Deploy the worker image that matches the database; an old worker must not write against a newer schema.',
      );
    }
    missing = expected.filter((file) => !done.has(file));
    if (missing.length === 0) return;
    await new Promise((resolve) => setTimeout(resolve, delayMs));
  }
  throw new Error(
    `Database schema is behind by: ${missing.join(', ')}. Start the API once to apply migrations.`,
  );
}
