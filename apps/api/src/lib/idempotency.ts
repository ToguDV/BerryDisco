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

export async function withIdempotency(
  sql: Sql,
  request: FastifyRequest,
  reply: FastifyReply,
  handler: () => Promise<IdempotentResult>,
): Promise<FastifyReply> {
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

  const requestHash = sha256Text(
    JSON.stringify({ method: request.method, url: request.url, body: request.body ?? null }),
  );

  const existing = await sql<{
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

  const result = await handler();

  const inserted = await sql<{ key: string }[]>`
    INSERT INTO idempotency_keys
      (key, method, path, request_hash, status_code, response, expires_at)
    VALUES (
      ${key}, ${request.method}, ${request.url}, ${requestHash}, ${result.status},
      ${result.body === undefined ? null : sql.json(jsonValue(result.body))},
      now() + interval '24 hours'
    )
    ON CONFLICT (key) DO NOTHING
    RETURNING key
  `;

  if (!inserted[0]) {
    const raced = await sql<{ request_hash: string; status_code: number; response: unknown }[]>`
      SELECT request_hash, status_code, response FROM idempotency_keys WHERE key = ${key}
    `;
    if (raced[0]) {
      if (raced[0].request_hash !== requestHash) {
        throw errors.conflict('This Idempotency-Key was used with a different request body.', {
          reason: 'idempotency_key_payload_mismatch',
        });
      }
      reply.header('idempotent-replay', 'true');
      return reply.code(raced[0].status_code).send(raced[0].response);
    }
  }

  for (const [name, value] of Object.entries(result.headers ?? {})) {
    reply.header(name, value);
  }
  return reply.code(result.status).send(result.body);
}
