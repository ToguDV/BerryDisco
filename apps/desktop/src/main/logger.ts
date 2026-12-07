/**
 * The desktop main process's log, and the redaction every line goes through.
 *
 * `docs/SECURITY.md` invariant 3: no password, token, `JWT_SECRET`, `Authorization` header or
 * refresh value reaches a log. The API and the worker get that from pino plus
 * `apps/api/src/lib/redact.ts`; the Electron main process had neither, so its boot path
 * serialised `{name, code, message}` by hand — three fields of an `Error` whose message or `cause`
 * can carry a request URL, a header dump or a library path. This module is the same discipline for
 * the third process: one JSON object per line on stderr, with the rules below applied to every
 * key, every string and every error, so no caller has to remember them.
 *
 * The rules, in the order they are applied to a string (SECURITY §7.6):
 *  1. `token=…`, `access_token=…`, `password=…`, `api_key=…` and friends → `[redacted]`;
 *  2. `Bearer …`, `Basic …`, `Token …` → `[redacted]`;
 *  3. a query string is dropped whole (`?[redacted]`): a key list is a list of names we guessed;
 *  4. an absolute filesystem path keeps only its last segment (`<redacted>/track.flac`);
 *  5. longer than `MAX_STRING_CHARS` → truncated. * A key whose *name* mentions a credential (`*token`, `*TokenHash`, `password`, `authorization`,
 * `cookie`, `api_key`, `idempotencyKey`, `secret`, `jwt`) is replaced without its value being read
 * at all, so a shape nobody anticipated still cannot leak.
 *
 * Rule 4 is stricter than the documents require. `docs/SECURITY.md` §7.6 names `original_filename`
 * as a field that may be logged and says it is "never a path" (§6.2); nothing in the document says
 * whether the desktop may write a library path, so this module takes the stricter reading and
 * keeps the leaf only. The consequence is deliberate: free text that happens to contain an
 * absolute path is redacted too, which is why callers log an operation id (`getTrack`) rather than
 * a URL.
 *
 * Error objects are read by property name, not by enumeration. Everything Node and Electron attach
 * to a failure — `code`, `errno`, `syscall`, `statusCode`, `cause` — is non-enumerable, so
 * `JSON.stringify(error)` is `{}` and `Object.entries(error)` is empty; the same graph can also be
 * circular (`err.cause.originalError === err` in Electron's IPC failures), which makes an
 * unguarded walk throw *inside* the logger, on the failure path, at the worst possible moment.
 * Both are handled here, and `logger.test.ts` fails if either regresses.
 */

export type LogLevel = 'debug' | 'info' | 'warn' | 'error';
/** `silent` is a level the caller may configure; it is never written into a line. */
export type LogLevelName = LogLevel | 'silent';

export interface LogFields {
  [key: string]: unknown;
}

/** One JSON object per line. Default: stderr, so `console` in the renderer cannot mix in. */
export type LogSink = (line: string) => void;

export interface Logger {
  readonly level: LogLevelName;
  debug(message: string, fields?: LogFields): void;
  info(message: string, fields?: LogFields): void;
  warn(message: string, fields?: LogFields): void;
  error(message: string, fields?: LogFields): void;
  /** A logger that adds `fields` to every line, and shares this one's level and sink. */
  child(fields: LogFields): Logger;
}

export interface LoggerOptions {
  /** Defaults to `LOG_LEVEL` (the name the API and the worker read), then `info`. */
  level?: LogLevelName;
  sink?: LogSink;
  /** Fields on every line, e.g. `{ service: 'berrydisco-desktop' }`. */
  base?: LogFields;
}

const LEVEL_WEIGHT: Record<LogLevel, number> = { debug: 10, info: 20, warn: 30, error: 40 };
const SILENT_WEIGHT = 100;

/** Depth, array length and string length caps: a log line is bounded work, not a dump. */
const MAX_DEPTH = 6;
const MAX_ARRAY_ITEMS = 50;
const MAX_OBJECT_KEYS = 50;
const MAX_STRING_CHARS = 2_000;

export const REDACTED = '[redacted]';

/**
 * A key that names a credential never has its value read. Deliberately broad: over-redacting a
 * field called `tokenCount` costs one useless log field, leaking a real one costs the account.
 */
const SECRET_KEY = /token|secret|password|passwd|authorization|cookie|apikey|api_?key|idempotency|signature|credential|bearer|jwt/i;

/**
 * `key=value`, `key: value` and a JSON `"key":"value"` all match: a serialised request body is
 * the most likely place a password reaches a log by accident (SECURITY §7.6).
 */
const CREDENTIAL_PAIR =
  /(["']?\b(?:token|access[_-]?token|refresh[_-]?token|id[_-]?token|session[_-]?token|api[_-]?key|apikey|password|passwd|secret|client[_-]?secret|authorization|sig|signature|code[_-]?verifier)\b["']?\s*[:=]\s*["']?)(?!(?:Bearer|Basic|Token)\b)([^"'&,\s}]+)/gi;
const SCHEME_CREDENTIAL = /\b(Bearer|Basic|Token)\s+[A-Za-z0-9._~+/=-]+/gi;
const QUERY_STRING = /\?[^\s"'}]+/g;

/** `C:\Users\…`, `\\server\share\…`, and `/home/…`: a root that a URL cannot start with. */
const ABSOLUTE_PATH = /(?<![\w/.~-])(?:[A-Za-z]:[\\/]|\\\\|\/)[^\s"'`,;:*?<>|)[\]{}]+/g;
/** `/tmp` has one separator; `/home/u/x.flac` has a directory in it. */
const HAS_DIRECTORY = /[\\/].+[\\/]/;

function truncate(value: string): string {
  return value.length <= MAX_STRING_CHARS ? value : `${value.slice(0, MAX_STRING_CHARS)}…[truncated]`;
}

/** Rule 4: keep the leaf, drop the directory. `ENOENT … '/home/u/x.flac'` → `<redacted>/x.flac`. */
function redactAbsolutePaths(value: string): string {
  return value.replace(ABSOLUTE_PATH, (match) => {
    if (!HAS_DIRECTORY.test(match)) return match;
    const separator = Math.max(match.lastIndexOf('/'), match.lastIndexOf('\\'));
    const leaf = match.slice(separator + 1);
    return leaf === '' ? '<redacted>' : `<redacted>/${leaf}`;
  });
}

/** Every string a line carries goes through here. Value-level belt and braces. */
export function redactText(value: string): string {
  // The scheme rule runs first: `Authorization: Bearer <token>` has to be seen as a scheme value,
  // not as a `key: value` pair whose value happens to be the word `Bearer`.
  const scrubbed = value
    .replace(SCHEME_CREDENTIAL, `$1 ${REDACTED}`)
    .replace(CREDENTIAL_PAIR, `$1${REDACTED}`)
    .replace(QUERY_STRING, '?[redacted]');
  return truncate(redactAbsolutePaths(scrubbed));
}

function scrub(value: unknown, depth: number, ancestors: Set<object>): unknown {
  if (value === null) return null;
  if (value === undefined) return undefined;
  if (typeof value === 'string') return redactText(value);
  if (typeof value === 'number') return Number.isFinite(value) ? value : String(value);
  if (typeof value === 'boolean' || typeof value === 'bigint') return typeof value === 'bigint' ? String(value) : value;
  if (typeof value === 'function' || typeof value === 'symbol') return `[${typeof value}]`;
  if (value instanceof Date) return redactText(value.toISOString());

  const object = value as object;
  if (ancestors.has(object)) return '[circular]';
  if (depth >= MAX_DEPTH) return '[depth limit]';

  ancestors.add(object);
  try {
    if (Array.isArray(object)) {
      const items = object.slice(0, MAX_ARRAY_ITEMS).map((item) => scrub(item, depth + 1, ancestors));
      if (object.length > MAX_ARRAY_ITEMS) items.push(`[${object.length - MAX_ARRAY_ITEMS} more]`);
      return items;
    }
    if (object instanceof Error) return scrubError(object, depth, ancestors);
    if (object instanceof Map) {
      const entries: LogFields = {};
      let count = 0;
      for (const [key, entry] of object) {
        if (count >= MAX_OBJECT_KEYS) break;
        entries[String(key)] = scrub(entry, depth + 1, ancestors);
        count += 1;
      }
      return entries;
    }
    if (object instanceof Set) return scrub([...object], depth, ancestors);

    const result: LogFields = {};
    let count = 0;
    for (const key of Object.keys(object)) {
      if (count >= MAX_OBJECT_KEYS) break;
      count += 1;
      if (SECRET_KEY.test(key)) {
        result[key] = REDACTED;
        continue;
      }
      try {
        result[key] = scrub((object as LogFields)[key], depth + 1, ancestors);
      } catch {
        // A getter that throws cannot cost the line: the point of the line is the failure it is
        // describing, which has already happened.
        result[key] = '[unserialisable]';
      }
    }
    return result;
  } finally {
    ancestors.delete(object);
  }
}

/**
 * The fields of a failure worth keeping.
 *
 * `message` and `stack` are scrubbed like any other string; `code`, `errno`, `syscall` and
 * `statusCode` are read by name because they are non-enumerable; `cause` is walked so an
 * `AggregateError` or a wrapped `TypeError: fetch failed` does not lose its reason. `path`,
 * `dest` and `syscall`'s arguments are *not* copied: they are the user's library, and the scrubbed
 * message already says which leaf failed.
 */
function scrubError(error: Error, depth: number, ancestors: Set<object>): LogFields {
  const source = error as Error & {
    code?: unknown;
    errno?: unknown;
    syscall?: unknown;
    statusCode?: unknown;
    cause?: unknown;
  };
  const fields: LogFields = {
    type: redactText(error.name || 'Error'),
    message: redactText(error.message ?? ''),
  };
  if (typeof source.stack === 'string') fields.stack = redactText(source.stack);
  if (source.code !== undefined && (typeof source.code === 'string' || typeof source.code === 'number')) {
    fields.code = redactText(String(source.code));
  }
  if (typeof source.errno === 'number') fields.errno = source.errno;
  if (typeof source.syscall === 'string') fields.syscall = redactText(source.syscall);
  if (typeof source.statusCode === 'number') fields.statusCode = source.statusCode;
  if (source.cause !== undefined && depth + 1 < MAX_DEPTH) {
    fields.cause = scrub(source.cause, depth + 1, ancestors);
  }
  // Own enumerable extras an Electron or Node error may carry (`requestId`, `url`, `header`…).
  for (const key of Object.keys(error)) {
    if (key in fields) continue;
    if (SECRET_KEY.test(key)) {
      fields[key] = REDACTED;
      continue;
    }
    try {
      fields[key] = scrub((error as unknown as LogFields)[key], depth + 1, ancestors);
    } catch {
      fields[key] = '[unserialisable]';
    }
  }
  return fields;
}

function levelFromEnv(): LogLevelName {
  const configured = (process.env.LOG_LEVEL ?? '').toLowerCase();
  if (configured === 'silent' || configured === 'debug' || configured === 'info' || configured === 'warn' || configured === 'error') {
    return configured;
  }
  return 'info';
}

function truncateLine(line: string): string {
  return line.endsWith('\n') ? line : `${line}\n`;
}

/**
 * Build a logger. `sink` exists for the tests (and for a future file writer); nothing in the app
 * passes it, so a release build writes to stderr and the launcher owns retention.
 */
export function createLogger(options: LoggerOptions = {}): Logger {
  const level = options.level ?? levelFromEnv();
  const threshold = level === 'silent' ? SILENT_WEIGHT : LEVEL_WEIGHT[level];
  const sink: LogSink =
    options.sink ??
    ((line: string): void => {
      try {
        process.stderr.write(truncateLine(line));
      } catch {
        // A packaged app launched from a desktop shortcut can have no console attached. A log
        // line is never the reason the process fails.
      }
    });
  const base = options.base ?? {};

  function emit(entryLevel: LogLevel, message: string, fields?: LogFields): void {
    if (LEVEL_WEIGHT[entryLevel] < threshold) return;
    let serialized: string;
    try {
      const ancestors = new Set<object>();
      const line: LogFields = {
        tsMs: Date.now(),
        level: entryLevel,
        ...(scrub(base, 0, ancestors) as LogFields),
        msg: redactText(message),
      };
      if (fields) {
        for (const [key, value] of Object.entries(fields)) {
          line[key] = SECRET_KEY.test(key) ? REDACTED : scrub(value, 0, ancestors);
        }
      }
      serialized = JSON.stringify(line);
    } catch {
      // A Proxy, a BigInt, a getter on the top-level field object: a log line is never worth the
      // failure path it was describing.
      serialized = JSON.stringify({ tsMs: Date.now(), level: entryLevel, msg: 'logger.serialize_failed' });
    }
    sink(`${serialized}\n`);
  }

  const logger: Logger = {
    level,
    debug: (message, fields) => emit('debug', message, fields),
    info: (message, fields) => emit('info', message, fields),
    warn: (message, fields) => emit('warn', message, fields),
    error: (message, fields) => emit('error', message, fields),
    child: (fields) => createLogger({ level, sink, base: { ...base, ...fields } }),
  };
  return logger;
}

/**
 * The process-wide logger. `service` mirrors `berrydisco-api` and `berrydisco-worker` so one
 * `journalctl` or one console shows which process wrote a line.
 */
export const logger: Logger = createLogger({ base: { service: 'berrydisco-desktop' } });
