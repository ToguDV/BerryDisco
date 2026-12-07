/**
 * The dev-credentials gate, in the shape of `readDevCredentials`: every case here except the first
 * is a "no". A packaged build must never sign in by itself, and an incomplete `.env` must leave
 * the gate manual rather than half filled.
 */

import { describe, expect, it } from 'vitest';

import { readDevCredentials, type DevCredentialsEnv } from './dev-credentials';

const env: DevCredentialsEnv = {
  VITE_BERRYDISCO_DEV_SERVER: ' http://127.0.0.1:8080 ',
  VITE_BERRYDISCO_DEV_EMAIL: 'owner@example.com',
  VITE_BERRYDISCO_DEV_PASSWORD: 'correct-horse-battery',
};

describe('readDevCredentials', () => {
  it('answers the three values from a dev build, trimmed and otherwise untouched', () => {
    expect(readDevCredentials(env, true)).toEqual({
      // Not normalised to an origin: `normalizeServerUrl` in the main process owns that rule, and
      // `session.connect` applies it before the value is stored.
      serverUrl: 'http://127.0.0.1:8080',
      email: 'owner@example.com',
      password: 'correct-horse-battery',
    });
  });

  it('answers nothing in a packaged build, even with a complete environment', () => {
    expect(readDevCredentials(env, false)).toBeNull();
  });

  it('answers nothing when any one of the three is missing or blank', () => {
    expect(
      readDevCredentials({ ...env, VITE_BERRYDISCO_DEV_PASSWORD: undefined }, true),
    ).toBeNull();
    expect(readDevCredentials({ ...env, VITE_BERRYDISCO_DEV_SERVER: '  ' }, true)).toBeNull();
    expect(readDevCredentials({ ...env, VITE_BERRYDISCO_DEV_EMAIL: '' }, true)).toBeNull();
    expect(readDevCredentials({}, true)).toBeNull();
  });
});
