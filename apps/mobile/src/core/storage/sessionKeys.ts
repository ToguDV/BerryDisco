/**
 * The three persisted secrets, and nothing else. A fourth key means a second source of identity;
 * `storage/sessionKeys.test.ts` fails if one appears.
 *
 * The access token is deliberately absent: it lives in memory (`http/tokenGate.ts`) for the
 * lifetime of the process (ADR-0004, SECURITY.md §4.2 M7).
 */
export const sessionKeys = {
  refreshToken: 'berrydisco.refresh_token',
  serverOrigin: 'berrydisco.server_origin',
  deviceId: 'berrydisco.device_id',
} as const;

export type SessionKey = (typeof sessionKeys)[keyof typeof sessionKeys];
