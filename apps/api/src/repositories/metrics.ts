import type { Sql } from '@berrydisco/db';

/**
 * SQL for the DB-derived Prometheus gauges. Aggregates only: `/metrics` must
 * never select per-track data, both for cardinality (OBSERVABILITY.md §6) and
 * because it is scraped on a timer.
 */

export interface ImportStatusCount {
  status: string;
  error_code: string | null;
  count: number;
}

export async function importStatusCounts(sql: Sql): Promise<ImportStatusCount[]> {
  return sql<ImportStatusCount[]>`
    SELECT status,
           error_code,
           count(*)::int AS count
    FROM import_jobs
    GROUP BY status, error_code
    ORDER BY status, error_code
  `;
}

export async function libraryTrackCount(sql: Sql): Promise<number> {
  const rows = await sql<{ count: number }[]>`SELECT count(*)::int AS count FROM tracks`;
  return Number(rows[0]?.count ?? 0);
}

export interface PoolConnectionCount {
  state: string;
  count: number;
}

/**
 * `pg_stat_activity` for this process's own connections, not the whole server:
 * the worker and any second client would otherwise be counted as the API's
 * pool. `current_setting('application_name')` is what `createSql()` set, so a
 * test harness and production both resolve their own rows.
 */
export async function poolConnectionCounts(sql: Sql): Promise<PoolConnectionCount[]> {
  return sql<PoolConnectionCount[]>`
    SELECT state, count(*)::int AS count
    FROM pg_stat_activity
    WHERE application_name = current_setting('application_name')
    GROUP BY state
    ORDER BY state
  `;
}
