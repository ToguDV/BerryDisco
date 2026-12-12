/**
 * The client's error taxonomy, mapped 1:1 from the contract's `error.code` enum
 * (`docs/api/API.md` §5, `docs/api/openapi.yaml` → `Error`).
 *
 * Two rules carried over from the Flutter client, both load-bearing:
 *
 * 1. **Never show the server's `message`.** It is prose the client does not control; the UI
 *    renders copy from `failureMessage()` instead (AC-03, DESIGN.md §7 copy budget).
 * 2. **Retry is a property of the code, not of the screen.** Only the three transient server
 *    codes and transport failures are retryable; `invalid_credentials` must never repeat.
 */

export type ErrorCode =
  | 'invalid_request'
  | 'validation_failed'
  | 'unauthorized'
  | 'token_expired'
  | 'invalid_credentials'
  | 'invalid_grant'
  | 'forbidden'
  | 'not_found'
  | 'conflict'
  | 'duplicate_track'
  | 'payload_too_large'
  | 'unsupported_codec'
  | 'rate_limited'
  | 'internal_error'
  | 'service_unavailable'
  | 'import_failed'
  | 'method_not_allowed';

/** Client-side upload failures that never travel on the wire. */
export type LocalUploadCode = 'file_changed' | 'file_unreadable';

export type UploadErrorCode = ErrorCode | LocalUploadCode;

const SERVER_CODES: readonly ErrorCode[] = [
  'invalid_request',
  'validation_failed',
  'unauthorized',
  'token_expired',
  'invalid_credentials',
  'invalid_grant',
  'forbidden',
  'not_found',
  'conflict',
  'duplicate_track',
  'payload_too_large',
  'unsupported_codec',
  'rate_limited',
  'internal_error',
  'service_unavailable',
  'import_failed',
  'method_not_allowed',
] as const;

export function isErrorCode(value: unknown): value is ErrorCode {
  return typeof value === 'string' && (SERVER_CODES as readonly string[]).includes(value);
}

export type ServerFailure = {
  kind: 'server';
  status: number;
  code: ErrorCode | null;
  requestId?: string;
  details: Record<string, unknown>;
};

export type NetworkFailure = { kind: 'network'; host?: string };

export type InputFailure = { kind: 'input'; message: string };

export type ApiFailure = ServerFailure | NetworkFailure | InputFailure;

export function serverFailure(
  status: number,
  code: ErrorCode | null,
  options: { requestId?: string; details?: Record<string, unknown> } = {},
): ServerFailure {
  return { kind: 'server', status, code, details: options.details ?? {}, requestId: options.requestId };
}

/** A retry can only fix transport trouble, a rate limit or a server that is briefly down. */
export function failureRetryable(failure: ApiFailure): boolean {
  switch (failure.kind) {
    case 'network':
      return true;
    case 'input':
      return false;
    case 'server':
      return (
        failure.code === 'service_unavailable' ||
        failure.code === 'internal_error' ||
        failure.code === 'rate_limited'
      );
  }
}

/** Narrows anything that escaped a repository into a failure the surface can render. */
export function failureOf(error: unknown): ApiFailure {
  if (error && typeof error === 'object' && 'kind' in error) {
    const kind = (error as { kind?: unknown }).kind;
    if (kind === 'server' || kind === 'network' || kind === 'input') {
      return error as ApiFailure;
    }
  }
  return serverFailure(0, null);
}

const REASON_COPY: Readonly<Record<string, string>> = {
  chunk_already_stored: 'That upload was corrupted. Upload it again.',
  upload_already_completed: 'That upload already finished.',
  idempotency_key_payload_mismatch: 'That upload clashes with an earlier one.',
  cursor_query_mismatch: 'The list changed. Reload it.',
  no_cover: 'This track has no cover art.',
};

const CODE_COPY: Readonly<Record<ErrorCode, string>> = {
  invalid_credentials: 'Email or password is incorrect.',
  invalid_grant: 'Session ended. Sign in again.',
  token_expired: 'Session ended. Sign in again.',
  unauthorized: 'Session ended. Sign in again.',
  forbidden: 'That action is not allowed.',
  method_not_allowed: 'That action is not allowed.',
  not_found: 'That item is no longer in your library.',
  conflict: 'That change conflicts with the server.',
  duplicate_track: 'Already in your library.',
  payload_too_large: 'That file is larger than the server allows.',
  unsupported_codec: 'That codec cannot be imported.',
  rate_limited: 'Too many attempts. Try again later.',
  service_unavailable: 'Server unavailable. Retry.',
  internal_error: 'The server failed. Retry.',
  import_failed: 'Import failed.',
  invalid_request: 'The request was rejected.',
  validation_failed: 'The request was rejected.',
};

const LOCAL_COPY: Readonly<Record<LocalUploadCode, string>> = {
  file_changed: 'That file changed. Add it again.',
  file_unreadable: 'That file cannot be read.',
};

/**
 * The one place a failure becomes a sentence. Every line is ≤ 12 words and ends with a period;
 * `failure_copy.test.ts` enforces both.
 */
export function failureMessage(failure: ApiFailure): string {
  if (failure.kind === 'network') return 'Server unreachable. Retry.';
  if (failure.kind === 'input') return failure.message;

  const reason = failure.details.reason;
  if (typeof reason === 'string' && REASON_COPY[reason]) return REASON_COPY[reason];
  if (failure.code === null) return 'The server returned an unreadable answer.';
  return CODE_COPY[failure.code];
}

export function uploadFailureMessage(code: UploadErrorCode): string {
  if (code === 'file_changed' || code === 'file_unreadable') return LOCAL_COPY[code];
  return CODE_COPY[code];
}
