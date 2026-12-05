import { createHash } from 'node:crypto';
import { errors } from './errors.js';

export interface CursorPayload {
  k: string | number | null;
  id: string;
  q: string;
}

export function queryFingerprint(input: unknown): string {
  return createHash('sha256').update(JSON.stringify(input)).digest('hex').slice(0, 16);
}

export function encodeCursor(payload: CursorPayload): string {
  return Buffer.from(JSON.stringify(payload), 'utf8').toString('base64url');
}

export function decodeCursor(cursor: string, fingerprint: string): CursorPayload {
  let parsed: unknown;
  try {
    parsed = JSON.parse(Buffer.from(cursor, 'base64url').toString('utf8'));
  } catch {
    throw errors.invalidRequest('The cursor is not a valid pagination token.', {
      reason: 'invalid_cursor',
    });
  }
  if (
    typeof parsed !== 'object' ||
    parsed === null ||
    !('k' in parsed) ||
    !('id' in parsed) ||
    !('q' in parsed) ||
    typeof (parsed as CursorPayload).q !== 'string' ||
    (parsed as CursorPayload).k !== null &&
      typeof (parsed as CursorPayload).k !== 'string' &&
      typeof (parsed as CursorPayload).k !== 'number'
  ) {
    throw errors.invalidRequest('The cursor is not a valid pagination token.', {
      reason: 'invalid_cursor',
    });
  }
  const payload = parsed as CursorPayload;
  if (payload.q !== fingerprint) {
    throw errors.invalidRequest(
      'The cursor was issued for a different sort or filter set.',
      { reason: 'cursor_query_mismatch' },
    );
  }
  if (typeof payload.id !== 'string') {
    throw errors.invalidRequest('The cursor is not a valid pagination token.', {
      reason: 'invalid_cursor',
    });
  }
  return payload;
}
