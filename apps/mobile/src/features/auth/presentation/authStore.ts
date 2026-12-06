import { create } from 'zustand';

import { failureMessage, type ApiFailure } from '@/core/errors/apiFailure';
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
};

/**
 * Auth state for the UI.
 *
 * It holds no token, no refresh callback and no HTTP code: the repository owns those. What it
 * owns is the navigation-relevant phase — restoring / signed out / signed in — and the one line
 * a form shows when an attempt fails.
 */
export function createAuthStore(repository: AuthRepository) {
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
        set({ failure: 'Email and password are required.' });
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
