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
 * prefix is ordered by name, and all three are additive. A prefix that is not four digits, or a name
 * that is not `NNNN_words.sql`, is ignored rather than guessed at.
 */
export async function listMigrations(dir = findMigrationsDir()): Promise<string[]> {
  const entries = await readdir(dir);
  return entries.filter((name) => MIGRATION_RE.test(name)).sort();
}

/**
 * Applies pending migrations under a Postgres advisory lock. Safe to call from
 * every process at boot; the API and the worker race, one wins, the other waits.
 */
export async function migrate(sql: Sql, dir = findMigrationsDir()): Promise<string[]> {
  const files = await listMigrations(dir);
  const applied: string[] = [];

  await sql`CREATE TABLE IF NOT EXISTS schema_migrations (
    name text PRIMARY KEY,
    applied_at timestamptz NOT NULL DEFAULT now()
  )`;

  await sql.begin(async (tx) => {
    await tx`SELECT pg_advisory_xact_lock(hashtext('berrydisco.migrations'))`;
    const rows = await tx<{ name: string }[]>`SELECT name FROM schema_migrations`;
    const done = new Set(rows.map((row) => row.name));

    for (const file of files) {
      if (done.has(file)) continue;
      const text = await readFile(join(dir, file), 'utf8');
      if (!text.trim()) continue;
      await tx.unsafe(text);
      await tx`INSERT INTO schema_migrations (name) VALUES (${file})`;
      applied.push(file);
    }
  });

  return applied;
}

/**
 * The worker must not run against a schema that has not been migrated yet.
 * It waits briefly, then fails with an actionable message instead of producing
 * half-written rows.
 */
export async function assertSchemaCurrent(sql: Sql, dir = findMigrationsDir()): Promise<void> {
  const expected = await listMigrations(dir);
  let missing: string[] = [];
  for (let attempt = 0; attempt < 30; attempt += 1) {
    const rows = await sql<{ name: string }[]>`
      SELECT name FROM schema_migrations
    `.catch(() => [] as { name: string }[]);
    const done = new Set(rows.map((row) => row.name));
    missing = expected.filter((file) => !done.has(file));
    if (missing.length === 0) return;
    await new Promise((resolve) => setTimeout(resolve, 2_000));
  }
  throw new Error(
    `Database schema is behind by: ${missing.join(', ')}. Start the API once to apply migrations.`,
  );
}
