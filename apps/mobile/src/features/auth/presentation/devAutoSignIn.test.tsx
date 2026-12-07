/**
 * The dev auto-sign-in: one attempt, in the right order, and a silent no in every release build.
 *
 * The store rule (`devSignIn`) is tested without React and without HTTP — the backend is a fake
 * because `AuthBackend` is a `Pick`, which is exactly why it is a `Pick`. The hook rule (once per
 * launch, only while signed out) is tested by rendering it, because it is a `useRef` and an
 * effect, and a pure function would not prove the second half.
 */

import { render, act, waitFor } from '@testing-library/react-native';
import { useStore } from 'zustand';

import type { DevDefaults } from '@/core/config/devDefaults';
import { serverFailure } from '@/core/errors/apiFailure';
import { createAuthStore, type AuthBackend, type AuthStore } from './authStore';
import { useDevAutoSignIn } from './useDevAutoSignIn';
import type { AuthSession } from '../domain/session';

const DEFAULTS: DevDefaults = {
  server: 'http://192.168.1.20:8080',
  email: 'owner@example.com',
  password: 'correct-horse-battery',
};

const SESSION: AuthSession = {
  account: { id: 'u1', email: 'owner@example.com', displayName: 'Owner' },
  accessExpiresAt: 0,
};

type Fake = {
  backend: AuthBackend;
  probe: jest.Mock;
  login: jest.Mock;
  origin: { value: string | null };
};

/**
 * A backend that remembers what `probe` was given, so `currentOrigin()` answers like the real
 * `ServerOriginStore` does: the origin only moves when the health check passes.
 */
function fakeBackend(probeFails = false): Fake {
  const origin = { value: null as string | null };
  const probe = jest.fn(async (address: string) => {
    // A transport failure, shaped like the one `ApiClient` throws: `failureMessage` reads
    // `details`, so a bare object would throw instead of showing a line.
    if (probeFails) throw serverFailure(0, null);
    origin.value = address.replace(/\/+$/, '');
  });
  const login = jest.fn(async () => SESSION);

  const backend: AuthBackend = {
    readOrigin: async () => origin.value,
    restore: async () => null,
    currentOrigin: () => origin.value,
    probe,
    login,
    logout: async () => undefined,
    forgetServer: async () => undefined,
    onSignedOut: () => () => undefined,
  };
  return { backend, probe, login, origin };
}

function signedOutStore(fake: Fake) {
  const store = createAuthStore(fake.backend);
  store.setState({ phase: 'signedOut', session: null, server: fake.origin.value, failure: null, busy: false });
  return store;
}

describe('devSignIn', () => {
  it('probes the dev server, then signs the dev account in', async () => {
    const fake = fakeBackend();
    const store = signedOutStore(fake);

    await store.getState().devSignIn(DEFAULTS);

    expect(fake.probe).toHaveBeenCalledWith(DEFAULTS.server);
    expect(fake.login).toHaveBeenCalledWith(DEFAULTS.email, DEFAULTS.password);
    expect(store.getState().phase).toBe('signedIn');
  });

  it('skips the probe when the remembered origin is already the dev server', async () => {
    const fake = fakeBackend();
    fake.origin.value = DEFAULTS.server;
    const store = signedOutStore(fake);

    await store.getState().devSignIn(DEFAULTS);

    expect(fake.probe).not.toHaveBeenCalled();
    expect(fake.login).toHaveBeenCalledTimes(1);
  });

  it('re-probes a stale origin instead of trusting it', async () => {
    const fake = fakeBackend();
    fake.origin.value = 'http://192.168.1.99:8080';
    const store = signedOutStore(fake);

    await store.getState().devSignIn(DEFAULTS);

    expect(fake.probe).toHaveBeenCalledWith(DEFAULTS.server);
    expect(fake.origin.value).toBe(DEFAULTS.server);
  });

  it('stops at the failure line when the server does not answer', async () => {
    const fake = fakeBackend(true);
    fake.origin.value = 'http://192.168.1.99:8080';
    const store = signedOutStore(fake);

    await store.getState().devSignIn(DEFAULTS);

    // No credentials are offered to a server that failed its health check: that would be a
    // second, different failure stacked under the first one.
    expect(fake.login).not.toHaveBeenCalled();
    expect(store.getState().failure).not.toBeNull();
    expect(store.getState().phase).toBe('signedOut');
  });

  it('answers with a failure line, not a throw, when the credentials are refused', async () => {
    const fake = fakeBackend();
    fake.login.mockRejectedValueOnce(serverFailure(401, 'invalid_credentials'));
    const store = signedOutStore(fake);

    await expect(store.getState().devSignIn(DEFAULTS)).resolves.toBeUndefined();
    expect(store.getState().failure).toBeTruthy();
    expect(store.getState().phase).toBe('signedOut');
  });
});

function Probe({ defaults, store }: { defaults: DevDefaults | null; store: ReturnType<typeof createAuthStore> }) {
  useDevAutoSignIn(defaults, <T,>(selector: (state: AuthStore) => T): T =>
    useStore(store, selector),
  );
  return null;
}

describe('useDevAutoSignIn', () => {
  it('signs in once the phase is signedOut', async () => {
    const fake = fakeBackend();
    const store = signedOutStore(fake);

    await render(<Probe defaults={DEFAULTS} store={store} />);

    await waitFor(() => expect(fake.login).toHaveBeenCalledTimes(1));
    expect(store.getState().phase).toBe('signedIn');
  });

  it('waits while the session is still being restored', async () => {
    const fake = fakeBackend();
    const store = createAuthStore(fake.backend);
    store.setState({ phase: 'restoring', server: null });

    const view = await render(<Probe defaults={DEFAULTS} store={store} />);
    expect(fake.probe).not.toHaveBeenCalled();

    // A stored session that turns out to be gone is the case the effect exists for.
    await act(async () => {
      store.setState({ phase: 'signedOut', server: null });
    });
    await waitFor(() => expect(fake.login).toHaveBeenCalledTimes(1));
    await view.unmount();
  });

  it('does nothing without defaults, which is every release build', async () => {
    const fake = fakeBackend();
    const store = signedOutStore(fake);

    await render(<Probe defaults={null} store={store} />);

    expect(fake.probe).not.toHaveBeenCalled();
    expect(fake.login).not.toHaveBeenCalled();
  });

  it('does not undo a sign-out taken during the session', async () => {
    const fake = fakeBackend();
    const store = signedOutStore(fake);

    const view = await render(<Probe defaults={DEFAULTS} store={store} />);
    await waitFor(() => expect(store.getState().phase).toBe('signedIn'));

    // Signing out re-renders the same hook: its one-shot guard is what keeps it signed out.
    await act(async () => {
      store.setState({ phase: 'signedOut', session: null });
    });
    await waitFor(() => expect(store.getState().phase).toBe('signedOut'));

    expect(fake.login).toHaveBeenCalledTimes(1);
    await view.unmount();
  });
});
