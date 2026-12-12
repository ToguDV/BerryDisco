import {
  failureMessage,
  failureOf,
  failureRetryable,
  serverFailure,
  uploadFailureMessage,
  isErrorCode,
  type ApiFailure,
  type ErrorCode,
} from './apiFailure';

const codes: ErrorCode[] = [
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
];

describe('failure copy', () => {
  it('maps every contract code to one line inside the copy budget', () => {
    for (const code of codes) {
      const line = failureMessage(serverFailure(400, code));
      expect(line.endsWith('.')).toBe(true);
      expect(line.split(/\s+/).length).toBeLessThanOrEqual(12);
      expect(line).not.toMatch(/[A-Z_]{3,}/);
    }
  });

  it('gives each code its own sentence, except inside one family', () => {
    const familyOf = (code: ErrorCode): string => {
      if (['invalid_grant', 'token_expired', 'unauthorized'].includes(code)) return 'session';
      if (['invalid_request', 'validation_failed'].includes(code)) return 'request-shape';
      if (['forbidden', 'method_not_allowed'].includes(code)) return 'not-allowed';
      return code;
    };
    const seen = new Map<string, string>();
    for (const code of codes) {
      const line = failureMessage(serverFailure(400, code));
      const previous = seen.get(line);
      if (previous) expect(familyOf(previous as ErrorCode)).toBe(familyOf(code));
      seen.set(line, code);
    }
  });

  it('reads the contract code, never the server message', () => {
    const failure = serverFailure(409, 'conflict', { details: { reason: 'chunk_already_stored' } });
    expect(failureMessage(failure)).toBe('That upload was corrupted. Upload it again.');
  });

  it('treats an unknown code as an unreadable answer, not a crash', () => {
    expect(failureMessage(serverFailure(500, null))).toBe('The server returned an unreadable answer.');
    expect(failureOf(new Error('boom'))).toEqual(serverFailure(0, null));
    expect(isErrorCode('nope')).toBe(false);
  });

  it('maps transport failures to a retryable line naming no host', () => {
    const failure: ApiFailure = { kind: 'network', host: 'pi5.lan' };
    expect(failureMessage(failure)).toBe('Server unreachable. Retry.');
    expect(failureRetryable(failure)).toBe(true);
  });

  it('offers a retry only for failures a retry can fix', () => {
    expect(failureRetryable(serverFailure(503, 'service_unavailable'))).toBe(true);
    expect(failureRetryable(serverFailure(500, 'internal_error'))).toBe(true);
    expect(failureRetryable(serverFailure(429, 'rate_limited'))).toBe(true);
    expect(failureRetryable(serverFailure(401, 'invalid_credentials'))).toBe(false);
    expect(failureRetryable(serverFailure(404, 'not_found'))).toBe(false);
    expect(failureRetryable({ kind: 'input', message: 'x' })).toBe(false);
  });

  it('has lines for the client-side upload failures', () => {
    expect(uploadFailureMessage('file_changed')).toBe('That file changed. Add it again.');
    expect(uploadFailureMessage('file_unreadable')).toBe('That file cannot be read.');
  });
});
