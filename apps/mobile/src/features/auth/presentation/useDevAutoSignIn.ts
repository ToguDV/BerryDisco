import { useEffect, useRef } from 'react';

import { readDevDefaults, type DevDefaults } from '@/core/config/devDefaults';
import { useAuth } from '@/core/services';
import type { AuthStore } from './authStore';

/** The shape of `useAuth`: a selector hook, so a test can hand over its own store. */
export type AuthSelector = <T>(selector: (state: AuthStore) => T) => T;

/**
 * Signs a dev build in with no taps: `connect` the `.env` server, then `signIn` the `.env`
 * account (`src/core/config/devDefaults.ts` says when the values exist at all).
 *
 * Three boundaries, because this is the one effect in the app that acts without a tap:
 *
 * - it runs **once per launch**; signing out stays signed out, and `changeServer` is not undone;
 * - it waits for `signedOut` — during `restoring` there is still a stored session to prefer;
 * - it does nothing when `readDevDefaults()` is null, which is every release build.
 *
 * Failures are not retried: the store keeps `failure`, the forms are prefilled and editable, and
 * the user taps. That is the difference between a convenience and a loop.
 */
export function useDevAutoSignIn(
  defaults: DevDefaults | null = readDevDefaults(),
  auth: AuthSelector = useAuth,
): void {
  const phase = auth((state) => state.phase);
  const devSignIn = auth((state) => state.devSignIn);
  const attempted = useRef(false);

  useEffect(() => {
    if (!defaults || attempted.current || phase !== 'signedOut') return;
    attempted.current = true;
    void devSignIn(defaults);
  }, [auth, defaults, devSignIn, phase]);
}
