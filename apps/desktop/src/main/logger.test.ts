/**
 * The desktop logger's one non-negotiable: a line it writes contains no credential.
 *
 * `docs/SECURITY.md` invariant 3 and §7.6, and the same canaries the API's suite uses
 * (`apps/api/test/security/log-redaction.test.ts`). The logger is exercised through an injected
 * sink, so this asserts on the exact bytes a release build would have written to stderr.
 *
 * The last block is a drift guard: the rules live in two places (the server's live in
 * `@berrydisco/redact`, this process's in `logger.ts`) and the test compares both against the
 * same canaries, so neither can quietly stop stripping one. The shared rules are a package
 * because an application must not import another application (ARCHITECTURE §4).
 */
import { describe, expect, it } from 'vitest';
import { redactText as apiRedactText, redactError as apiRedactError } from '@berrydisco/redact';
import { createLogger, redactText, type LogFields, type LogLevelName } from './logger.js';

const ACCESS_TOKEN = 'eyJhbGciOiJIUzI1NiJ9.access-canary-0123456789.signature-canary';
const REFRESH_TOKEN = 'refresh-canary-0123456789abcdef0123456789abcdef';
const PASSWORD = 'password-canary-0123456789';
const API_KEY = 'api-key-canary-0123456789';
const JWT_SECRET = 'jwt-secret-canary-0123456789';
const IDEMPOTENCY_KEY = 'idempotency-canary-0123456789';
const COOKIE = 'cookie-canary-0123456789';

const CANARIES = [ACCESS_TOKEN, REFRESH_TOKEN, PASSWORD, API_KEY, JWT_SECRET, IDEMPOTENCY_KEY, COOKIE];

function capture(level: LogLevelName = 'debug') {
  const lines: string[] = [];
  const logger = createLogger({ level, sink: (line) => lines.push(line) });
  return {
    logger,
    lines,
    text: (): string => lines.join(''),
    /** Every line must be one JSON object: a secret cannot hide in a second, unparsed line. */
    records: (): LogFields[] =>
      lines.map((line) => {
        expect(line.endsWith('\n'), 'one line per record').toBe(true);
        expect(line.indexOf('\n'), 'JSON, escaped, not a raw newline').toBe(line.length - 1);
        return JSON.parse(line) as LogFields;
      }),
  };
}

describe('desktop logger', () => {
  it('writes one JSON object per line, with a level and a timestamp', () => {
    const captured = capture();
    captured.logger.info('session.restore.started', { attempt: 1 });
    const [record] = captured.records();
    expect(record?.level).toBe('info');
    expect(record?.msg).toBe('session.restore.started');
    expect(record?.service).toBeUndefined();
    expect(typeof record?.tsMs).toBe('number');
    expect(record?.attempt).toBe(1);
  });

  it('drops a level below the threshold and keeps the ones at or above it', () => {
    const captured = capture('warn');
    captured.logger.debug('debug.hidden');
    captured.logger.info('info.hidden');
    captured.logger.warn('warn.shown');
    captured.logger.error('error.shown');
    expect(captured.records().map((record) => record.msg)).toEqual(['warn.shown', 'error.shown']);
  });

  it('honours child bindings and silent', () => {
    const captured = capture('silent');
    captured.logger.error('nothing.written');
    expect(captured.lines).toHaveLength(0);

    const lines: string[] = [];
    const quiet = createLogger({ level: 'debug', sink: (line) => lines.push(line), base: { service: 'berrydisco-desktop' } });
    quiet.child({ component: 'uploads' }).info('queue.loaded', { rows: 2 });
    const record = JSON.parse(lines[0] ?? '{}') as LogFields;
    expect(record.service).toBe('berrydisco-desktop');
    expect(record.component).toBe('uploads');
    expect(record.rows).toBe(2);
  });

  it('never writes a credential, whatever field it arrives in', () => {
    const captured = capture();
    captured.logger.error('auth.refresh.failed', {
      accessToken: ACCESS_TOKEN,
      refreshToken: REFRESH_TOKEN,
      password: PASSWORD,
      apiKey: API_KEY,
      idempotencyKey: IDEMPOTENCY_KEY,
      authorization: `Bearer ${ACCESS_TOKEN}`,
      cookie: `access_token=${ACCESS_TOKEN}`,
      JWT_SECRET,
      tokenHash: 'token-hash-canary-0123456789',
      credentials: { refresh: REFRESH_TOKEN, password: PASSWORD },
    });
    captured.logger.warn(`retrying with Authorization: Bearer ${ACCESS_TOKEN}`);
    captured.logger.info('stream.failed', {
      url: `http://localhost:8080/api/v1/tracks?token=${ACCESS_TOKEN}&refresh_token=${REFRESH_TOKEN}`,
      header: `cookie: access_token=${COOKIE}`,
      body: `{"password":"${PASSWORD}","client_secret":"${JWT_SECRET}"}`,
    });
    captured.logger.info('login.failed', {
      err: new Error(`POST /api/v1/auth/login?token=${ACCESS_TOKEN} failed with password=${PASSWORD}`),
    });

    const text = captured.text();
    // Not vacuous: the lines were written and the useful parts survived.
    expect(captured.records()).toHaveLength(4);
    expect(text).toContain('auth.refresh.failed');
    expect(text).toContain('[redacted]');
    for (const canary of [...CANARIES, 'token-hash-canary-0123456789']) {
      expect(text, canary).not.toContain(canary);
    }
    expect(text).not.toMatch(/\bBearer\s+[A-Za-z0-9._~+/=-]{8,}/);
    expect(text).not.toMatch(/\?[A-Za-z0-9._-]*token=/i);
  });

  it('redacts a bare token that a message interpolated as a URL query', () => {
    const captured = capture();
    captured.logger.error('upload.cancel.failed', {
      err: new Error(`GET /api/v1/uploads/0194?access_token=${ACCESS_TOKEN} refused`),
      note: `Authorization=${ACCESS_TOKEN}`,
    });
    const text = captured.text();
    expect(text).not.toContain(ACCESS_TOKEN);
    expect(text).toContain('upload.cancel.failed');
  });

  it('survives a circular error graph and still reads its non-enumerable fields', () => {
    const captured = capture();
    const error = new Error('write EPIPE') as Error & { code?: string; requestId?: string; cause?: unknown };
    // Node and Electron attach these as non-enumerable: `JSON.stringify(error)` is `{}`.
    Object.defineProperty(error, 'code', { value: 'EPIPE', enumerable: false, writable: true });
    Object.defineProperty(error, 'errno', { value: -32, enumerable: false, writable: true });
    Object.defineProperty(error, 'statusCode', { value: 502, enumerable: false, writable: true });
    const wrapper = new Error('ipc invoke failed');
    error.cause = { originalError: error, wrapper };
    wrapper.cause = error;

    expect(() => captured.logger.error('desktop.boot.failed', { err: error })).not.toThrow();
    const record = captured.records()[0];
    const err = record?.err as LogFields;
    expect(err.type).toBe('Error');
    expect(err.message).toBe('write EPIPE');
    expect(err.code).toBe('EPIPE');
    expect(err.errno).toBe(-32);
    expect(err.statusCode).toBe(502);
    expect(JSON.stringify(err)).toContain('[circular]');

    const cause = err.cause as LogFields;
    expect(JSON.stringify(cause)).toContain('originalError');
    expect(JSON.stringify(cause)).not.toContain('"cause":{"cause"');
  });

  it('keeps the leaf of an absolute path and drops the directory', () => {
    const captured = capture();
    captured.logger.warn('upload.row.failed', {
      path: '/home/togu/Music/Artist/Album/01 - Track.flac',
      winPath: 'C:\\Users\\togu\\Music\\Artist\\02 - Track.flac',
      relative: 'Artist/Album/03.flac',
    });
    const text = captured.text();
    expect(text).not.toContain('/home/togu/Music');
    expect(text).not.toContain('C:\\Users\\togu');
    expect(text).toContain('01 - Track.flac');
    expect(text).toContain('02 - Track.flac');
    // A relative path names no home directory, so it is left readable for support.
    expect(text).toContain('Artist/Album/03.flac');
  });

  it('cannot be made to write a second line', () => {
    const captured = capture();
    captured.logger.error('queue.corrupt\n{"level":"info","msg":"forged"}', { detail: 'line one\nline two' });
    // Exactly one record: a newline in a message or a field is escaped by JSON, so a filename
    // cannot forge a line (SECURITY §7.6).
    expect(captured.records()).toHaveLength(1);
    expect(captured.lines[0]?.split('\n')).toHaveLength(2);
  });

  it('does not throw on a structure it cannot serialise', () => {
    const captured = capture();
    const hostile: LogFields = {};
    Object.defineProperty(hostile, 'boom', {
      enumerable: true,
      get() {
        throw new Error('getter exploded');
      },
    });
    // The walk reads own enumerable keys, so this throws there and must not escape the logger.
    expect(() => captured.logger.error('hostile', { hostile })).not.toThrow();
    expect(captured.lines.length).toBeGreaterThan(0);
  });
});

describe('desktop logger redaction rules', () => {
  it('redacts a URL query string and a bearer value in free text', () => {
    expect(redactText('http://localhost:8080/api/v1/tracks?folder=x&token=y')).toBe(
      'http://localhost:8080/api/v1/tracks?[redacted]',
    );
    expect(redactText('http://localhost:8080/api/v1/health')).toBe('http://localhost:8080/api/v1/health');
    expect(redactText('fetch failed for ?ids=1,2')).toBe('fetch failed for ?[redacted]');
  });

  it('agrees with the API redaction on every canary the API strips', () => {
    const samples = [
      `token=${ACCESS_TOKEN}`,
      `refresh_token=${REFRESH_TOKEN}`,
      `password=${PASSWORD}`,
      `api_key=${API_KEY}`,
      `Authorization: Bearer ${ACCESS_TOKEN}`,
      `Basic ${ACCESS_TOKEN}`,
      `GET /api/v1/tracks?access_token=${ACCESS_TOKEN}`,
      `client_secret=${JWT_SECRET}`,
    ];
    for (const sample of samples) {
      const server = apiRedactText(sample);
      const desktop = redactText(sample);
      for (const canary of CANARIES) {
        if (!server.includes(canary)) expect(desktop, `${sample} → ${canary}`).not.toContain(canary);
      }
    }
  });

  it('agrees with the API error serialiser on a message that carries a credential', () => {
    const error = new Error(`login failed: password=${PASSWORD}`);
    const server = JSON.stringify(apiRedactError(error));
    const desktop = redactText(JSON.stringify({ message: error.message, stack: error.stack ?? '' }));
    expect(server).not.toContain(PASSWORD);
    expect(desktop).not.toContain(PASSWORD);
  });
});
