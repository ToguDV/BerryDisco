import type { Sql } from '@berrydisco/db';

/**
 * SQL behind the health/readiness probes (AGENTS.md §5: routes stay thin, SQL lives in
 * `repositories/`). The metrics ready gauge uses the same two checks.
 */

/** `SELECT 1`: the database answers. Throws when it does not. */
export async function pingDatabase(sql: Sql): Promise<void> {
  await sql`SELECT 1`;
}

/** Import jobs that are in flight (`queued` or `running`): the readiness `jobs.queued` field. */
export async function countInFlightImportJobs(sql: Sql): Promise<number> {
  const rows = await sql<{ count: number }[]>`
    SELECT count(*)::int AS count FROM import_jobs WHERE status IN ('queued', 'running')
  `;
  return Number(rows[0]?.count ?? 0);
}
