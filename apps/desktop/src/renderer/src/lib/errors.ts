import type { IpcFailure } from '@berrydisco/contracts';

export class QueryError extends Error {
  constructor(
    readonly code: string,
    readonly status: number | null,
    readonly requestId: string | null,
    readonly details: Record<string, unknown> | null = null,
  ) {
    super(code);
    this.name = 'QueryError';
  }
}

export function errorMessage(code: string | null | undefined): string {
  switch (code) {
    case 'invalid_credentials':
      return 'Email or password is wrong.';
    case 'rate_limited':
      // One line, no blame (`design/DESIGN.md` §7). The wait itself is a
      // number: the drawer shows it once for the whole queue.
      return 'Waiting for the server.';
    case 'network_unreachable':
    case 'health_unavailable':
      return 'No response from that address.';
    case 'token_expired':
    case 'invalid_grant':
    case 'unauthorized':
    case 'auth_required':
      return 'Your session has expired.';
    case 'not_found':
      return 'That item is no longer in your library.';
    case 'conflict':
      return 'That change conflicts with the server.';
    case 'duplicate_track':
      return 'Already in your library.';
    case 'unsupported_codec':
      return "This file type isn't supported yet.";
    case 'payload_too_large':
      return 'That file is too large.';
    case 'insufficient_storage':
      return 'The server is low on free space.';
    case 'validation_failed':
    case 'invalid_request':
      return 'That input is not valid.';
    case 'invalid_url':
      return 'That address is not a server URL.';
    case 'service_unavailable':
      return 'The server is not ready.';
    case 'internal_error':
      return 'The server could not complete that.';
    case 'upload_session_lost':
      return 'The upload session expired.';
    case 'checksum_mismatch':
      return 'The file changed while uploading.';
    case 'file_changed':
      return 'The file changed while uploading.';
    case 'file_missing':
      return 'That file is missing.';
    case 'file_damaged':
      return 'This file is damaged and could not be repaired.';
    case 'server_changed':
      return 'Queued for a different server.';
    case 'import_timeout':
      return 'The import is taking too long.';
    case 'import_failed':
      return 'The server could not import that file.';
    case 'import_not_found':
      return 'The import job is gone.';
    case 'idempotency_key_payload_mismatch':
      return 'That change conflicts with the server.';
    case 'upload_already_completed':
      return 'That upload already completed.';
    case 'server_unconfigured':
      return 'No server is configured.';
    case 'forbidden':
    case 'method_not_allowed':
      return 'That action is not allowed.';
    case 'queue_incomplete':
      return 'Could not load the complete queue.';
    default:
      return 'The request did not complete.';
  }
}

export function failureCode(failure: unknown): string | null {
  if (failure && typeof failure === 'object' && 'code' in failure) {
    const code = (failure as IpcFailure).code;
    return typeof code === 'string' ? code : null;
  }
  return null;
}

export function failureMessage(failure: unknown): string {
  return errorMessage(failureCode(failure));
}
