import { create } from 'zustand';

import type { DevDefaults } from '@/core/config/devDefaults';
import { failureMessage, type ApiFailure } from '@/core/errors/apiFailure';
import { t } from '@/i18n';
import type { AuthRepository } from '../data/authRepository';
import { restoringAuth, type AuthSession, type AuthState } from '../domain/session';

export type AuthStore = AuthState & {
  /** Resolves when the cold-start restore has finished, for tests and the splash. */
  restored: Promise<void> | null;
  boot: () => Promise<void>;
  connect: (address: string) => Promise<void>;
  signIn: (email: string, password: string) => Promise<void>;
  signOut: (allDevices: boolean) => Promise<void>;
  changeServer: () => Promise<void>;
  clearFailure: () => void;
  /**
   * Dev builds only: `connect` then `signIn` with the values from `.env`
   * (`src/core/config/devDefaults.ts`). The caller decides *whether* to run it; this decides
   * *what happened*, so a refused probe leaves the prefilled form and its line instead of a
   * second attempt with credentials the server never accepted.
   */
  devSignIn: (defaults: DevDefaults) => Promise<void>;
};

/**
 * The slice of the repository the store drives.
 *
 * Narrow on purpose: the store's rules (which phase, which failure, which navigation) are worth
 * testing without HTTP, and `AuthRepository` has private state a fake could never satisfy.
 */
export type AuthBackend = Pick<
  AuthRepository,
  'readOrigin' | 'restore' | 'currentOrigin' | 'probe' | 'login' | 'logout' | 'forgetServer' | 'onSignedOut'
>;

/**
 * Auth state for the UI.
 *
 * It holds no token, no refresh callback and no HTTP code: the repository owns those. What it
 * owns is the navigation-relevant phase — restoring / signed out / signed in — and the one line
 * a form shows when an attempt fails.
 */
export function createAuthStore(repository: AuthBackend) {
  const store = create<AuthStore>((set, get) => ({
    ...restoringAuth,
    restored: null,

    async boot() {
      const running = (async () => {
        try {
          const origin = await repository.readOrigin();
          const session = await repository.restore();
          if (session) {
            set({ phase: 'signedIn', session, server: origin, failure: null, busy: false });
            return;
          }
          set({ phase: 'signedOut', session: null, server: origin, failure: null, busy: false });
        } catch (error) {
          // A rejected refresh has already deleted the token; the user is simply signed out.
          set({
            phase: 'signedOut',
            session: null,
            server: repository.currentOrigin(),
            failure: isInvalidGrant(error) ? null : failureLine(error),
            busy: false,
          });
        }
      })();
      set({ restored: running });
      await running;
    },

    async connect(address) {
      set({ busy: true, failure: null });
      try {
        await repository.probe(address);
        set({
          busy: false,
          phase: 'signedOut',
          server: repository.currentOrigin(),
          failure: null,
        });
      } catch (error) {
        set({
          busy: false,
          phase: 'signedOut',
          server: repository.currentOrigin(),
          failure: failureLine(error),
        });
      }
    },

    async signIn(email, password) {
      const trimmedEmail = email.trim();
      if (!trimmedEmail || !password) {
        set({ failure: t('login.requiredFields') });
        return;
      }
      set({ busy: true, failure: null });
      try {
        const session = await repository.login(trimmedEmail, password);
        set({ busy: false, phase: 'signedIn', session, failure: null });
      } catch (error) {
        set({ busy: false, failure: failureLine(error) });
      }
    },

    async signOut(allDevices) {
      set({ busy: true });
      await repository.logout(allDevices);
      set({
        busy: false,
        phase: 'signedOut',
        session: null,
        server: get().server,
        failure: null,
      });
    },

    async changeServer() {
      await repository.forgetServer();
      set({ phase: 'signedOut', session: null, server: null, failure: null, busy: false });
    },

    clearFailure() {
      set({ failure: null });
    },

    async devSignIn(defaults) {
      // Nothing to fill in while the client is mid-boot or already signed in; a sign-out during
      // the session must not be undone, which is what the caller's one-shot guard is for.
      if (get().phase !== 'signedOut') return;
      // A remembered origin that is not the dev server is a stale LAN address from an earlier
      // run (DHCP moved the host), so it is re-probed rather than trusted.
      if (get().server !== defaults.server) await get().connect(defaults.server);
      const reached = get();
      if (reached.server !== defaults.server || reached.failure) return;
      await reached.signIn(defaults.email, defaults.password);
    },
  }));

  repository.onSignedOut(() => {
    store.setState({ phase: 'signedOut', session: null, failure: null, busy: false });
  });

  return store;
}

export type AuthStoreApi = ReturnType<typeof createAuthStore>;

function failureLine(error: unknown): string {
  return failureMessage(error as ApiFailure);
}

function isInvalidGrant(error: unknown): boolean {
  return Boolean(
    error &&
      typeof error === 'object' &&
      (error as { kind?: string }).kind === 'server' &&
      (error as { code?: string }).code === 'invalid_grant',
  );
}

export type { AuthSession };
