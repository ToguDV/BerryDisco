/**
 * Snapshot equality (docs/qa/TESTING.md §3.3): the migrated schema, read from
 * `information_schema`/`pg_catalog`, must match the committed `schema-snapshot.json`.
 * A migration that changes the schema without regenerating the file fails here
 * with a line diff; `pnpm schema:snapshot` rewrites the file.
 *
 * The suite owns a dedicated database (`berrydisco_schema_snapshot_test`, reset to
 * a schemaless `public` and migrated in `beforeAll`) for the same reason as
 * `migrate.test.ts`: the shared test database carries other suites' objects.
 */
import { readFile } from 'node:fs/promises';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { Sql } from './client.js';
import {
  buildSchemaSnapshot,
  openMigratedSchemaSnapshotDatabase,
  serializeSchemaSnapshot,
} from './schema-snapshot.js';

const TEST_DATABASE_URL =
  process.env.TEST_DATABASE_URL ??
  process.env.DATABASE_URL ??
  'postgres://berrydisco:test@localhost:55432/berrydisco_test';

const SNAPSHOT_URL = new URL('./schema-snapshot.json', import.meta.url);

let sql: Sql;

/**
 * A multiset line diff: `-` lines present in the committed file but not the live
 * snapshot, `+` lines present only live. Pretty-printed JSON means a changed
 * column shows as exactly its own lines (plus a closing-comma line), not as every
 * line after it shifted by one.
 */
function diffLines(expected: string, actual: string): string {
  const remaining = new Map<string, number>();
  for (const line of expected.split('\n')) {
    remaining.set(line, (remaining.get(line) ?? 0) + 1);
  }
  const added: string[] = [];
  for (const line of actual.split('\n')) {
    const count = remaining.get(line) ?? 0;
    if (count > 0) remaining.set(line, count - 1);
    else added.push(line);
  }
  const removed: string[] = [];
  for (const [line, count] of remaining) {
    for (let index = 0; index < count; index += 1) removed.push(line);
  }

  const lines = [
    ...removed.slice(0, 40).map((line) => `-${line}`),
    ...added.slice(0, 40).map((line) => `+${line}`),
  ];
  const hidden = removed.length + added.length - lines.length;
  if (hidden > 0) lines.push(`… and ${hidden} more differing lines`);
  return lines.join('\n');
}

beforeAll(async () => {
  sql = await openMigratedSchemaSnapshotDatabase(TEST_DATABASE_URL);
});

afterAll(async () => {
  await sql.end({ timeout: 5 });
});

describe('schema snapshot', () => {
  it('matches the committed schema-snapshot.json', async () => {
    const committed = await readFile(SNAPSHOT_URL, 'utf8');
    const live = serializeSchemaSnapshot(await buildSchemaSnapshot(sql));
    if (live !== committed) {
      throw new Error(
        'Schema snapshot is stale: the migrated schema differs from ' +
          'packages/db/src/schema-snapshot.json.\n' +
          'Regenerate it with `pnpm schema:snapshot` (TEST_DATABASE_URL set) and commit the file with the migration.\n' +
          diffLines(committed, live),
      );
    }
    expect(live).toBe(committed);
  });

  it('is stable across two builds of the same database', async () => {
    const first = serializeSchemaSnapshot(await buildSchemaSnapshot(sql));
    const second = serializeSchemaSnapshot(await buildSchemaSnapshot(sql));
    expect(second).toBe(first);
  });
});
