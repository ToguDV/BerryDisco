import type { ZodError } from 'zod';
import type { ErrorCode } from '@berrydisco/contracts';

export interface ErrorDetail {
  [key: string]: unknown;
}

export class ApiError extends Error {
  readonly status: number;
  readonly code: ErrorCode;
  readonly details?: ErrorDetail;
  readonly headers?: Record<string, string>;

  constructor(
    status: number,
    code: ErrorCode,
    message: string,
    details?: ErrorDetail,
    headers?: Record<string, string>,
  ) {
    super(message);
    this.name = 'ApiError';
    this.status = status;
    this.code = code;
    this.details = details;
    this.headers = headers;
  }
}

export const errors = {
  invalidRequest(message = 'The request is malformed or contradictory.', details?: ErrorDetail) {
    return new ApiError(400, 'invalid_request', message, details);
  },
  validation(message = 'The request failed schema validation.', details?: ErrorDetail) {
    return new ApiError(422, 'validation_failed', message, details);
  },
  unauthorized(message = 'Authentication is required.') {
    return new ApiError(401, 'unauthorized', message);
  },
  tokenExpired(message = 'The access token has expired.') {
    return new ApiError(401, 'token_expired', message);
  },
  invalidCredentials(message = 'Email or password is incorrect.') {
    return new ApiError(401, 'invalid_credentials', message);
  },
  invalidGrant(message = 'The refresh token is not valid.') {
    return new ApiError(401, 'invalid_grant', message);
  },
  forbidden(message = 'This operation is forbidden.') {
    return new ApiError(403, 'forbidden', message);
  },
  notFound(message = 'The requested resource does not exist.', details?: ErrorDetail) {
    return new ApiError(404, 'not_found', message, details);
  },
  conflict(message = 'The request conflicts with current server state.', details?: ErrorDetail) {
    return new ApiError(409, 'conflict', message, details);
  },
  duplicateTrack(message: string, existingTrackId: string) {
    return new ApiError(409, 'duplicate_track', message, { existingTrackId });
  },
  payloadTooLarge(message: string, details?: ErrorDetail) {
    return new ApiError(413, 'payload_too_large', message, details);
  },
  unsupportedCodec(message: string, details?: ErrorDetail) {
    return new ApiError(415, 'unsupported_codec', message, details);
  },
  rateLimited(retryAfterSeconds: number) {
    return new ApiError(429, 'rate_limited', 'Too many requests.', undefined, {
      'Retry-After': String(Math.max(1, Math.ceil(retryAfterSeconds))),
    });
  },
  internal(message = 'An unexpected server error occurred.') {
    return new ApiError(500, 'internal_error', message);
  },
  unavailable(message = 'The service is not ready.', details?: ErrorDetail) {
    return new ApiError(503, 'service_unavailable', message, details);
  },
};

export function zodToDetails(error: ZodError): { fields: { path: string; message: string }[] } {
  return {
    fields: error.issues.map((issue) => ({
      path: issue.path.length ? issue.path.join('.') : '(root)',
      message: issue.message,
    })),
  };
}
