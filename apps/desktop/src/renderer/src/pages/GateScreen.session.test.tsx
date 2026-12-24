// @vitest-environment jsdom
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { SessionState } from '@berrydisco/contracts';
import { GateScreen } from './GateScreen';
import { useSessionState } from '../lib/session';

const unsigned: SessionState = {
  signedIn: false,
  serverUrl: 'http://localhost:8080',
  user: null,
  serverInfo: null,
  deviceId: 'device-1',
  encryptionAvailable: true,
  mediaBaseUrl: null,
};

const signedIn: SessionState = {
  ...unsigned,
  signedIn: true,
  user: {
    id: 'u1',
    email: 'owner@example.com',
    displayName: 'Owner',
    createdAt: '2026-12-01T00:00:00Z',
    lastLoginAt: '2026-12-23T00:00:00Z',
  },
};

function AppLike(): React.ReactNode {
  const session = useSessionState();
  if (!session) return <div>boot</div>;
  if (!session.signedIn) return <GateScreen />;
  return <div>signed-in-shell</div>;
}

beforeEach(() => {
  Object.defineProperty(window, 'berry', {
    configurable: true,
    value: {
      session: {
        // Even if a concurrent session.get() still answers the old unsigned state,
        // the login result must win and stay in the session cache.
        get: vi.fn(async () => unsigned),
        onChange: vi.fn(() => () => undefined),
        connect: vi.fn(async () => ({
          ok: true,
          value: {
            serverUrl: 'http://localhost:8080',
            health: { status: 'ok', version: '1.0.0', uptimeSec: 1, time: '2026-12-23T00:00:00Z' },
            unencrypted: false,
          },
        })),
        login: vi.fn(async () => ({ ok: true, value: signedIn })),
      },
    },
  });
});

afterEach(() => {
  cleanup();
  Reflect.deleteProperty(window, 'berry');
  vi.restoreAllMocks();
});

describe('GateScreen session transition', () => {
  it('leaves the gate for the shell when login succeeds even with an unsigned get() available', async () => {
    const client = new QueryClient({
      defaultOptions: { queries: { retry: false, gcTime: Infinity }, mutations: { retry: false } },
    });
    render(
      <QueryClientProvider client={client}>
        <AppLike />
      </QueryClientProvider>,
    );

    expect(await screen.findByRole('heading', { name: 'Sign in' })).toBeTruthy();
    fireEvent.change(screen.getByLabelText('Email'), { target: { value: 'owner@example.com' } });
    fireEvent.change(screen.getByLabelText('Password'), { target: { value: 'secret' } });
    fireEvent.click(screen.getByRole('button', { name: 'Sign in' }));

    expect(await screen.findByText('signed-in-shell')).toBeTruthy();
    expect(client.getQueryData<SessionState>(['session'])?.signedIn).toBe(true);
    await waitFor(() => expect(screen.queryByRole('heading', { name: 'Sign in' })).toBeNull());
  });
});
