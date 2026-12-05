import { createHash } from 'node:crypto';
import type { FastifyReply, FastifyRequest } from 'fastify';

export function weakEtag(payload: string | Buffer): string {
  const hash = createHash('sha1').update(payload).digest('hex').slice(0, 16);
  return `W/"${hash}"`;
}

export function ifNoneMatch(request: FastifyRequest, etag: string): boolean {
  const header = request.headers['if-none-match'];
  if (!header) return false;
  return header
    .split(',')
    .map((value) => value.trim())
    .some((value) => value === etag || value === '*');
}

/**
 * Sends a JSON body with a weak validator. A matching `If-None-Match` answers
 * 304 with no body, which is what every list/detail GET in the contract does.
 */
export function sendJson(
  request: FastifyRequest,
  reply: FastifyReply,
  body: unknown,
  status = 200,
  etagSource: unknown = body,
): FastifyReply {
  const payload = JSON.stringify(body);
  const etag = weakEtag(JSON.stringify(etagSource));
  reply.header('etag', etag);
  if (ifNoneMatch(request, etag)) {
    reply.code(304);
    return reply.send();
  }
  reply.code(status).type('application/json; charset=utf-8');
  return reply.send(payload);
}
