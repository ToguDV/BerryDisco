import type { Sql } from '@berrydisco/db';

/**
 * Run `work` inside one transaction on a connection the caller already owns.
 *
 * `sql.begin()` takes a fresh connection from the pool. Inside `withIdempotency`
 * the request already holds its connection for the key's advisory lock and
 * overlapping same-key deliveries each hold one, so asking the pool for a second
 * one is how a pool of `DATABASE_POOL_MAX` connections starves; `reserve()`'s
 * connection does not expose `begin()`, hence the explicit statements. The
 * callback must do all its SQL on `sql` (the connection it was given).
 */
export async function inTransaction<T>(sql: Sql, work: () => Promise<T>): Promise<T> {
  await sql.unsafe('BEGIN');
  try {
    const result = await work();
    await sql.unsafe('COMMIT');
    return result;
  } catch (error) {
    await sql.unsafe('ROLLBACK').catch(() => undefined);
    throw error;
  }
}
