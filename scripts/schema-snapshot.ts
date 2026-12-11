/**
 * Regenerates `packages/db/src/schema-snapshot.json` from the migrated schema
 * (docs/qa/TESTING.md §3.3). Run after adding or changing a migration, with a test
 * database URL set; the snapshot is built in the dedicated per-process
 * `berrydisco_schema_snapshot_test_<pid>` database derived from it, reset and migrated
 * from scratch, so objects other suites left in the named database never leak in:
 *
 *   TEST_DATABASE_URL=postgres://berrydisco:test@localhost:55432/berrydisco_test \
 *     pnpm schema:snapshot
 *
 * `packages/db/src/schema-snapshot.test.ts` fails until this file is regenerated
 * and committed with the migration. The per-process database is dropped in the
 * `finally` (see `dropSchemaSnapshotDatabase`), so runs leave nothing behind. Index/default text is deparsed, so stable per
 * Postgres major (pinned `postgres:16-alpine`), not across majors.
 */
import { writeFile } from 'node:fs/promises';
import {
  buildSchemaSnapshot,
  dropSchemaSnapshotDatabase,
  openMigratedSchemaSnapshotDatabase,
  serializeSchemaSnapshot,
  type Sql,
} from '@berrydisco/db';

const url = process.env.TEST_DATABASE_URL ?? process.env.DATABASE_URL;
if (!url) {
  console.error(
    'TEST_DATABASE_URL is required (see the header of scripts/schema-snapshot.ts)',
  );
  process.exit(1);
}

const output = new URL('../packages/db/src/schema-snapshot.json', import.meta.url);
let sql: Sql | undefined;
try {
  sql = await openMigratedSchemaSnapshotDatabase(url);
  const snapshot = await buildSchemaSnapshot(sql);
  await writeFile(output, serializeSchemaSnapshot(snapshot));
  const columns = snapshot.tables.reduce((total, table) => total + table.columns.length, 0);
  const indexes = snapshot.tables.reduce((total, table) => total + table.indexes.length, 0);
  console.log(
    `Wrote packages/db/src/schema-snapshot.json: ${snapshot.tables.length} tables, ` +
      `${columns} columns, ${indexes} indexes.`,
  );
} finally {
  if (sql) await sql.end({ timeout: 5 });
  await dropSchemaSnapshotDatabase(url);
}
