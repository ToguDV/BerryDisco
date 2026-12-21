import type { FastifyReply, FastifyRequest } from 'fastify';
import type { Sql } from '@berrydisco/db';
import { isUuid, jsonValue } from '@berrydisco/db';
import { sha256Text } from '@berrydisco/fs';
import { errors } from './errors.js';

export interface IdempotentResult {
  status: number;
  body: unknown;
  headers?: Record<string, string>;
}

function readIdempotencyKey(request: FastifyRequest): { key: string; requestHash: string } {
  const header = request.headers['idempotency-key'];
  const key = Array.isArray(header) ? header[0] : header;
  if (!key) {
    throw errors.invalidRequest('Idempotency-Key is required on this operation.', {
      reason: 'missing_idempotency_key',
    });
  }
  if (!isUuid(key)) {
    throw errors.invalidRequest('Idempotency-Key must be a UUID.', {
      reason: 'invalid_idempotency_key',
    });
  }
  return {
    key,
    requestHash: sha256Text(
      JSON.stringify({ method: request.method, url: request.url, body: request.body ?? null }),
    ),
  };
}

export async function withIdempotency(
  sql: Sql,
  request: FastifyRequest,
  reply: FastifyReply,
  handler: (conn: Sql) => Promise<IdempotentResult>,
): Promise<FastifyReply> {
  const { key, requestHash } = readIdempotencyKey(request);

  // Two overlapping deliveries of one key used to both run the handler: each
  // read no row, ran its work, and the loser only learned about the winner when
  // its INSERT hit `ON CONFLICT DO NOTHING` — two upload sessions (one of them a
  // silent open slot for 48 h), or two `import_jobs` rows and two
  // `import.upload` sends for one upload. SECURITY §1 invariant 5: replaying a
  // key never creates a second row.
  //
  // A session advisory lock on the key serialises the deliveries across API
  // processes with nothing stateful outside Postgres (ADR-0003) and needs no
  // schema change; Postgres releases it by itself when the connection dies, so
  // a crash never leaves a claim behind. The lock lives on a reserved connection
  // and the handler runs on that same connection: a delivery holds exactly one
  // pool connection, so overlapping keys can never deadlock a pool of
  // `DATABASE_POOL_MAX` connections by waiting for a second one while holding
  // the first.
  const conn = await sql.reserve();
  let locked = false;
  try {
    await conn`SELECT pg_advisory_lock(hashtextextended(${key}, 0))`;
    locked = true;

    const existing = await conn<{
      method: string;
      path: string;
      request_hash: string;
      status_code: number;
      response: unknown;
    }[]>`
      SELECT method, path, request_hash, status_code, response
      FROM idempotency_keys
      WHERE key = ${key} AND expires_at > now()
    `;

    if (existing[0]) {
      if (existing[0].request_hash !== requestHash) {
        throw errors.conflict('This Idempotency-Key was used with a different request body.', {
          reason: 'idempotency_key_payload_mismatch',
        });
      }
      reply.header('idempotent-replay', 'true');
      return reply.code(existing[0].status_code).send(existing[0].response);
    }

    const result = await handler(conn);

    // The lock is held, so no other delivery of this key can be between its read
    // and its write: a conflict here is an expired row being replaced, never a
    // live one. A handler that throws skips this and consumes no key.
    await conn`
      INSERT INTO idempotency_keys
        (key, method, path, request_hash, status_code, response, expires_at)
      VALUES (
        ${key}, ${request.method}, ${request.url}, ${requestHash}, ${result.status},
        ${result.body === undefined ? null : conn.json(jsonValue(result.body))},
        now() + interval '24 hours'
      )
      ON CONFLICT (key) DO UPDATE SET
        method = EXCLUDED.method,
        path = EXCLUDED.path,
        request_hash = EXCLUDED.request_hash,
        status_code = EXCLUDED.status_code,
        response = EXCLUDED.response,
        created_at = now(),
        expires_at = EXCLUDED.expires_at
    `;

    for (const [name, value] of Object.entries(result.headers ?? {})) {
      reply.header(name, value);
    }
    return reply.code(result.status).send(result.body);
  } finally {
    if (locked) {
      await conn`SELECT pg_advisory_unlock(hashtextextended(${key}, 0))`.catch(() => undefined);
    }
    conn.release();
  }
}

/**
 * Transactional variant for handlers whose work is itself one transaction
 * (offline playlist mutation replay): the key is claimed inside the same
 * transaction as the work, so two concurrent deliveries of one key cannot
 * both apply. The claim insert (`ON CONFLICT DO NOTHING`) waits on a
 * concurrent uncommitted claim for the same key; the loser then reads the
 * winner's committed row — with the stored response the winner wrote before
 * committing — and applies nothing. A handler that throws rolls the claim
 * back with the work, so a failed request consumes no key.
 *
 * Unlike `withIdempotency`, the handler runs on the transaction client:
 * it must not open its own transaction.
 */
export async function withIdempotencyTransactional(
  sql: Sql,
  request: FastifyRequest,
  reply: FastifyReply,
  handler: (tx: Sql) => Promise<IdempotentResult>,
): Promise<FastifyReply> {
  const { key, requestHash } = readIdempotencyKey(request);

  type Outcome =
    | { kind: 'result'; result: IdempotentResult }
    | { kind: 'replay'; status: number; body: unknown };

  const outcome = await sql.begin(async (tx) => {
    const txSql = tx as unknown as Sql;
    let claimed = false;
    for (let attempt = 0; attempt < 3 && !claimed; attempt += 1) {
      const inserted = await txSql<{ key: string }[]> `
        INSERT INTO idempotency_keys
          (key, method, path, request_hash, status_code, response, expires_at)
        VALUES (
          ${key}, ${request.method}, ${request.url}, ${requestHash}, 0, NULL,
          now() + interval '24 hours'
        )
        ON CONFLICT (key) DO NOTHING
        RETURNING key
      `;
      if (inserted[0]) {
        claimed = true;
        break;
      }
      const existing = await txSql<
        { request_hash: string; status_code: number; response: unknown; expires_at: Date | string }[]
      >`
        SELECT request_hash, status_code, response, expires_at
        FROM idempotency_keys
        WHERE key = ${key}
      `;
      const row = existing[0];
      if (row && new Date(row.expires_at).getTime() > Date.now()) {
        if (row.request_hash !== requestHash) {
          throw errors.conflict('This Idempotency-Key was used with a different request body.', {
            reason: 'idempotency_key_payload_mismatch',
          });
        }
        if (row.status_code === 0) {
          // Unreachable through this helper: the placeholder status is only
          // ever visible inside the claiming transaction, which rewrites it
          // before committing.
          throw errors.unavailable('This Idempotency-Key is still in progress.', {
            reason: 'idempotency_key_in_progress',
          });
        }
        const replay: Outcome = { kind: 'replay', status: row.status_code, body: row.response };
        return replay;
      }
      // Only an expired row conflicts: drop it and claim again.
      await txSql`DELETE FROM idempotency_keys WHERE key = ${key} AND expires_at <= now()`;
    }
    if (!claimed) {
      throw errors.unavailable('This Idempotency-Key is still in progress.', {
        reason: 'idempotency_key_in_progress',
      });
    }

    const result = await handler(txSql);
    await txSql`
      UPDATE idempotency_keys
      SET status_code = ${result.status},
          response = ${result.body === undefined ? null : txSql.json(jsonValue(result.body))}
      WHERE key = ${key}
    `;
    const done: Outcome = { kind: 'result', result };
    return done;
  });

  if (outcome.kind === 'replay') {
    reply.header('idempotent-replay', 'true');
    return reply.code(outcome.status).send(outcome.body);
  }
  for (const [name, value] of Object.entries(outcome.result.headers ?? {})) {
    reply.header(name, value);
  }
  return reply.code(outcome.result.status).send(outcome.result.body);
}
