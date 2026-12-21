/**
 * Closed set of structured log events (`docs/ops/OBSERVABILITY.md` §3).
 *
 * The document is the event contract: every row is emitted by the code, and a new event
 * needs a row there in the same PR. Call sites type the `event` field with
 * `satisfies LogEvent` (or pass it to a helper typed `LogEvent`), so a typo is a compile
 * error instead of a line nobody can find.
 */
export const LOG_EVENTS = [
  'http.request',
  'auth.login.succeeded',
  'auth.login.failed',
  'auth.token.reused',
  'import.started',
  'import.succeeded',
  'import.failed',
  'job.retry',
  'job.dead_letter',
  'stream.range_invalid',
  'library.scan.done',
  'library.gc.done',
  'library.organise.done',
  'ready.failed',
  'config.invalid',
] as const;

export type LogEvent = (typeof LOG_EVENTS)[number];
