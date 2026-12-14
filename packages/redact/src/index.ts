/**
 * SEC-25/SEC-26 and SECURITY invariant 3: a credential belongs in
 * `Authorization: Bearer` and nowhere else. It follows that no part of a URL
 * that could carry one may reach a log line.
 *
 * Fastify's default pino `req` serializer prints `req.url` verbatim, so a
 * `?token=…` is written to disk by the "incoming request" line *before* any
 * handler runs. Redacting inside the handler cannot cover an error path, a
 * redirect or a route that never matches; redacting inside the logger can. The
 * serializers in `apps/api/src/app.ts` call the helpers below.
 *
 * This lives in a package rather than in `apps/api/src/lib/` because the
 * desktop's logger suite compares its own redaction against these rules: an
 * application must not import another application (ARCHITECTURE §4), and the
 * layering test now fails when a relative path tries to.
 */

/** Query strings are dropped whole: a key list is a list of the names we guessed. */
export function redactUrl(url: unknown): string {
  if (typeof url !== 'string') return '[unavailable]';
  const queryStart = url.indexOf('?');
  if (queryStart === -1) return url;
  return `${url.slice(0, queryStart)}?[redacted]`;
}

const CREDENTIAL_PAIR =
  /\b(token|access[_-]?token|refresh[_-]?token|id[_-]?token|api[_-]?key|apikey|password|passwd|secret|authorization)=([^&\s"'}]+)/gi;
const BEARER_VALUE = /\b(Bearer|Basic|Token)\s+[A-Za-z0-9._~+/=-]+/gi;
const QUERY_STRING = /\?[^\s"'}]+/g;

/**
 * Belt and braces for free-form text (an `Error.message`, a stack, a string
 * field): strips credentials that were pasted into a URL or a header dump.
 */
export function redactText(value: unknown): string {
  if (typeof value !== 'string') return String(value);
  return value
    .replace(CREDENTIAL_PAIR, '$1=[redacted]')
    .replace(BEARER_VALUE, '$1 [redacted]')
    .replace(QUERY_STRING, '?[redacted]');
}

/** The pino `req` serializer. Keeps the path and the verb, drops the query. */
export interface SerializedRequest {
  [key: string]: unknown;
  method?: string;
  url: string;
  host?: string;
  remoteAddress?: string;
  remotePort?: number;
}

export function redactRequest(request: unknown): SerializedRequest {
  const req = (request ?? {}) as {
    method?: unknown;
    url?: unknown;
    host?: unknown;
    hostname?: unknown;
    ip?: unknown;
    remoteAddress?: unknown;
    remotePort?: unknown;
    socket?: { remotePort?: unknown };
  };
  const host = req.host ?? req.hostname;
  const remoteAddress = req.ip ?? req.remoteAddress;
  const remotePort = req.remotePort ?? req.socket?.remotePort;
  return {
    method: typeof req.method === 'string' ? req.method : undefined,
    url: redactUrl(req.url),
    host: typeof host === 'string' ? host : undefined,
    remoteAddress: typeof remoteAddress === 'string' ? remoteAddress : undefined,
    remotePort: typeof remotePort === 'number' ? remotePort : undefined,
  };
}

/** The pino `err` serializer, with the same scrubbing applied to its strings. */
export interface SerializedError {
  [key: string]: unknown;
  type: string;
  message: string;
  stack: string;
}

export function redactError(error: unknown): SerializedError {
  if (!(error instanceof Error)) {
    return { type: typeof error, message: redactText(error), stack: '' };
  }
  const withCode = error as Error & { code?: unknown; statusCode?: unknown };
  return {
    type: error.name,
    message: redactText(error.message),
    stack: redactText(error.stack ?? ''),
    ...(withCode.code === undefined ? {} : { code: withCode.code }),
    ...(withCode.statusCode === undefined ? {} : { statusCode: withCode.statusCode }),
  };
}
