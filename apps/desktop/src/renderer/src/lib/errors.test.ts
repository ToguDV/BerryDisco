import { describe, expect, it } from 'vitest';
import { errorMessage, failureCode, failureMessage, QueryError } from './errors';

// Every code the contracts can carry, pinned to the one line the UI shows for it
// (DESIGN.md §7: one line, no blame, no explainer). A new server code that lands
// without a row here falls through to the default line, which the last case pins.
const CASES: ReadonlyArray<readonly [string, string]> = [
  ['invalid_credentials', 'Email or password is wrong.'],
  ['rate_limited', 'Waiting for the server.'],
  ['network_unreachable', 'No response from that address.'],
  ['health_unavailable', 'No response from that address.'],
  ['token_expired', 'Your session has expired.'],
  ['invalid_grant', 'Your session has expired.'],
  ['unauthorized', 'Your session has expired.'],
  ['auth_required', 'Your session has expired.'],
  ['not_found', 'That item is no longer in your library.'],
  ['conflict', 'That change conflicts with the server.'],
  ['duplicate_track', 'Already in your library.'],
  ['unsupported_codec', "This file type isn't supported yet."],
  ['payload_too_large', 'That file is too large.'],
  ['insufficient_storage', 'The server is low on free space.'],
  ['validation_failed', 'That input is not valid.'],
  ['invalid_request', 'That input is not valid.'],
  ['invalid_url', 'That address is not a server URL.'],
  ['service_unavailable', 'The server is not ready.'],
  ['internal_error', 'The server could not complete that.'],
  ['upload_session_lost', 'The upload session expired.'],
  ['checksum_mismatch', 'The file changed while uploading.'],
  ['file_changed', 'The file changed while uploading.'],
  ['file_missing', 'That file is missing.'],
  ['file_damaged', 'This file is damaged and could not be repaired.'],
  ['server_changed', 'Queued for a different server.'],
  ['import_timeout', 'The import is taking too long.'],
  ['import_failed', 'The server could not import that file.'],
  ['import_not_found', 'The import job is gone.'],
  ['idempotency_key_payload_mismatch', 'That change conflicts with the server.'],
  ['upload_already_completed', 'That upload already completed.'],
  ['server_unconfigured', 'No server is configured.'],
  ['forbidden', 'That action is not allowed.'],
  ['method_not_allowed', 'That action is not allowed.'],
  ['queue_incomplete', 'Could not load the complete queue.'],
  ['some_code_the_client_has_not_met', 'The request did not complete.'],
];

describe('errorMessage', () => {
  it.each(CASES)('%s -> %s', (code, message) => {
    expect(errorMessage(code)).toBe(message);
  });

  it('answers the default line for a missing code', () => {
    expect(errorMessage(null)).toBe('The request did not complete.');
    expect(errorMessage(undefined)).toBe('The request did not complete.');
    expect(errorMessage('')).toBe('The request did not complete.');
  });
});

describe('failureCode', () => {
  it('reads a string code off a failure object', () => {
    expect(failureCode({ code: 'not_found', message: 'Not Found', requestId: 'r1' })).toBe('not_found');
  });

  it('is null for anything that is not an object carrying a string code', () => {
    expect(failureCode(null)).toBeNull();
    expect(failureCode(undefined)).toBeNull();
    expect(failureCode('not_found')).toBeNull();
    expect(failureCode(404)).toBeNull();
    expect(failureCode({ message: 'no code here' })).toBeNull();
    expect(failureCode({ code: 404 })).toBeNull();
    expect(failureCode({ code: null })).toBeNull();
  });
});

describe('failureMessage', () => {
  it('maps a coded failure to its line and everything else to the default', () => {
    expect(failureMessage({ code: 'token_expired' })).toBe('Your session has expired.');
    expect(failureMessage(new Error('boom'))).toBe('The request did not complete.');
    expect(failureMessage(undefined)).toBe('The request did not complete.');
  });
});

describe('QueryError', () => {
  it('carries code, status and request id under its own name', () => {
    const error = new QueryError('rate_limited', 429, 'req-1');
    expect(error).toBeInstanceOf(Error);
    expect(error.name).toBe('QueryError');
    expect(error.message).toBe('rate_limited');
    expect(error.code).toBe('rate_limited');
    expect(error.status).toBe(429);
    expect(error.requestId).toBe('req-1');
    expect(error.details).toBeNull();
    expect(new QueryError('internal_error', null, null).status).toBeNull();
    expect(
      new QueryError('not_found', 404, null, { reason: 'lyrics_pending' }).details,
    ).toEqual({ reason: 'lyrics_pending' });
  });
});
