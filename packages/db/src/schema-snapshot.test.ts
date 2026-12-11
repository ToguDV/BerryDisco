/**
 * Snapshot equality (docs/qa/TESTING.md §3.3): the migrated schema, read from
 * `information_schema`/`pg_catalog`, must match the committed `schema-snapshot.json`.
 * A migration that changes a table, column, index or primary-key/unique constraint
 * without regenerating the file fails here with a structural diff naming the
 * table/column/index and the field; `pnpm schema:snapshot` rewrites the file.
 * Views, sequences, triggers, foreign keys, check constraints and enum/domain
 * definitions are outside this snapshot (see TESTING.md §3.3).
 *
 * The suite owns a dedicated per-process database (`berrydisco_schema_snapshot_test_<pid>`,
 * reset to a schemaless `public` and migrated in `beforeAll`, dropped in `afterAll`) for the same reason as
 * `migrate.test.ts`: the shared test database carries other suites' objects. The snapshot
 * includes `schema_migrations` (created by `migrate.ts`), so a change there also needs
 * `pnpm schema:snapshot`.
 */
import { readFile } from 'node:fs/promises';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { Sql } from './client.js';
import {
  buildSchemaSnapshot,
  dropSchemaSnapshotDatabase,
  openMigratedSchemaSnapshotDatabase,
  serializeSchemaSnapshot,
  type SchemaSnapshot,
} from './schema-snapshot.js';

const TEST_DATABASE_URL =
  process.env.TEST_DATABASE_URL ??
  process.env.DATABASE_URL ??
  'postgres://berrydisco:test@localhost:55432/berrydisco_test';

const SNAPSHOT_URL = new URL('./schema-snapshot.json', import.meta.url);

let sql: Sql | undefined;

type Named = { name: string };

function byName<T extends Named>(entries: T[]): Map<string, T> {
  return new Map(entries.map((entry) => [entry.name, entry]));
}

function diffNamed<T extends Named>(
  label: string,
  committed: T[],
  live: T[],
  lines: string[],
): void {
  const liveByName = byName(live);
  const committedByName = byName(committed);
  for (const entry of committed) {
    const liveEntry = liveByName.get(entry.name);
    if (!liveEntry) {
      lines.push(`- ${label} ${entry.name} removed`);
    } else if (JSON.stringify(entry) !== JSON.stringify(liveEntry)) {
      const fields = new Set([...Object.keys(entry), ...Object.keys(liveEntry)]);
      for (const field of fields) {
        const before = (entry as Record<string, unknown>)[field];
        const after = (liveEntry as Record<string, unknown>)[field];
        if (JSON.stringify(before) !== JSON.stringify(after)) {
          lines.push(
            `~ ${label} ${entry.name}.${field}: committed=${JSON.stringify(before)} live=${JSON.stringify(after)}`,
          );
        }
      }
    }
  }
  for (const entry of live) {
    if (!committedByName.has(entry.name)) lines.push(`+ ${label} ${entry.name} added`);
  }
}

/** Structural diff keyed by table/column/index/constraint name, with field context. */
function diffSnapshots(committed: SchemaSnapshot, live: SchemaSnapshot): string {
  const lines: string[] = [];
  const liveTables = new Map(live.tables.map((t) => [`${t.schema}.${t.name}`, t]));
  const committedTables = new Map(committed.tables.map((t) => [`${t.schema}.${t.name}`, t]));
  for (const table of committed.tables) {
    const liveTable = liveTables.get(`${table.schema}.${table.name}`);
    if (!liveTable) {
      lines.push(`- table ${table.schema}.${table.name} removed`);
      continue;
    }
    diffNamed(`column ${table.schema}.${table.name}`, table.columns, liveTable.columns, lines);
    diffNamed(`index ${table.schema}.${table.name}`, table.indexes, liveTable.indexes, lines);
    diffNamed(
      `constraint ${table.schema}.${table.name}`,
      table.constraints,
      liveTable.constraints,
      lines,
    );
  }
  for (const table of live.tables) {
    if (!committedTables.has(`${table.schema}.${table.name}`)) {
      lines.push(`+ table ${table.schema}.${table.name} added`);
    }
  }
  if (lines.length <= 80) return lines.join('\n');
  return [
    ...lines.slice(0, 80),
    `… and ${lines.length - 80} more differences`,
  ].join('\n');
}

beforeAll(async () => {
  sql = await openMigratedSchemaSnapshotDatabase(TEST_DATABASE_URL);
});

afterAll(async () => {
  if (sql) await sql.end({ timeout: 5 });
  await dropSchemaSnapshotDatabase(TEST_DATABASE_URL);
});

describe('schema snapshot', () => {
  it('matches the committed schema-snapshot.json', async () => {
    const committedText = await readFile(SNAPSHOT_URL, 'utf8');
    const live = await buildSchemaSnapshot(sql as Sql);
    const liveText = serializeSchemaSnapshot(live);
    if (liveText !== committedText) {
      const committed = JSON.parse(committedText) as SchemaSnapshot;
      throw new Error(
        'Schema snapshot is stale: the migrated schema differs from ' +
          'packages/db/src/schema-snapshot.json.\n' +
          'Regenerate it with `pnpm schema:snapshot` (TEST_DATABASE_URL set) and commit the file with the migration.\n' +
          diffSnapshots(committed, live),
      );
    }
    expect(liveText).toBe(committedText);
  });

  it('is stable across two builds of the same database', async () => {
    const first = serializeSchemaSnapshot(await buildSchemaSnapshot(sql as Sql));
    const second = serializeSchemaSnapshot(await buildSchemaSnapshot(sql as Sql));
    expect(second).toBe(first);
  });
});
