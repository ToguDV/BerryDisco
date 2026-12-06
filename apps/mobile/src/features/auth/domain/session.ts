/**
 * The signed-in session as the UI sees it.
 *
 * There is deliberately **no token field**: the access token lives in the in-memory gate and
 * the refresh token in the keystore (ADR-0004). A session object that carried a token would be
 * one `JSON.stringify` away from a log line or a screenshot fixture.
 */
export type Account = {
  id: string;
  email: string;
  displayName: string;
};

export type AuthSession = {
  account: Account;
  /** Epoch ms. The access token expires here; the gate rotates it lazily. */
  accessExpiresAt: number;
};

export type AuthPhase = 'restoring' | 'signedOut' | 'signedIn';

export type AuthState = {
  phase: AuthPhase;
  session: AuthSession | null;
  /** The connected origin, or null before one is chosen. */
  server: string | null;
  /** One line for the form, cleared on the next attempt. */
  failure: string | null;
  busy: boolean;
};

export const restoringAuth: AuthState = {
  phase: 'restoring',
  session: null,
  server: null,
  failure: null,
  busy: false,
};
