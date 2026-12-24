// @vitest-environment jsdom
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ConnectResult } from '@berrydisco/contracts';
import { GateScreen } from './GateScreen';

const session = vi.hoisted(() => ({
  current: {
    signedIn: false,
    serverUrl: null as string | null,
    user: null,
    serverInfo: null,
    deviceId: 'device-1',
    encryptionAvailable: true,
    mediaBaseUrl: null,
  },
}));

vi.mock('../lib/session', () => ({
  useSessionState: () => session.current,
  useMediaBaseUrl: () => null,
}));

const connectResult: ConnectResult = {
  serverUrl: 'https://music.example.tld',
  health: { status: 'ok', version: '1.0.0', uptimeSec: 1, time: '2026-12-23T00:00:00Z' },
  unencrypted: false,
};

function renderGate() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={client}>
      <GateScreen />
    </QueryClientProvider>,
  );
}

beforeEach(() => {
  session.current = {
    signedIn: false,
    serverUrl: null,
    user: null,
    serverInfo: null,
    deviceId: 'device-1',
    encryptionAvailable: true,
    mediaBaseUrl: null,
  };
  const connect = vi.fn(async () => ({ ok: true as const, value: connectResult }));
  const login = vi.fn(async () => ({
    ok: true as const,
    value: {
      signedIn: true,
      serverUrl: 'https://music.example.tld',
      user: null,
      serverInfo: null,
      deviceId: 'device-1',
      encryptionAvailable: true,
      mediaBaseUrl: null,
    },
  }));
  Object.defineProperty(window, 'berry', {
    configurable: true,
    value: { session: { connect, login } },
  });
});

afterEach(() => {
  cleanup();
  Reflect.deleteProperty(window, 'berry');
});

describe('GateScreen', () => {
  it('verifies a server, then signs in with the accessible labels', async () => {
    renderGate();

    expect(screen.getByRole('heading', { name: 'Connect' })).toBeTruthy();
    expect(screen.getByLabelText('Server')).toBeTruthy();
    fireEvent.change(screen.getByLabelText('Server'), {
      target: { value: 'https://music.example.tld' },
    });
    fireEvent.blur(screen.getByLabelText('Server'));
    expect(await screen.findByText(/Reachable/)).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Connect' }));

    expect(await screen.findByRole('heading', { name: 'Sign in' })).toBeTruthy();
    expect(screen.getByText('music.example.tld')).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Edit' })).toBeTruthy();

    fireEvent.change(screen.getByLabelText('Email'), { target: { value: 'owner@example.com' } });
    fireEvent.change(screen.getByLabelText('Password'), { target: { value: 'secret' } });
    fireEvent.click(screen.getByRole('button', { name: 'Sign in' }));

    await waitFor(() =>
      expect(window.berry.session.login).toHaveBeenCalledWith({
        serverUrl: connectResult.serverUrl,
        email: 'owner@example.com',
        password: 'secret',
      }),
    );
  });

  it('shows the connect error and Test again on failure', async () => {
    Object.defineProperty(window, 'berry', {
      configurable: true,
      value: {
        session: {
          connect: vi.fn(async () => ({
            ok: false as const,
            error: { code: 'network_unreachable', status: null, requestId: null },
          })),
          login: vi.fn(),
        },
      },
    });
    renderGate();

    fireEvent.change(screen.getByLabelText('Server'), { target: { value: 'https://missing.tld' } });
    fireEvent.click(screen.getByRole('button', { name: 'Connect' }));

    expect(await screen.findByRole('alert')).toBeTruthy();
    expect(screen.getByText('No response from that address.')).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Test again' })).toBeTruthy();
    expect(screen.getByRole('heading', { name: 'Connect' })).toBeTruthy();
  });

  it('connects on the first click even when the blur reachability check is still in flight', async () => {
    let resolveConnect: (value: { ok: true; value: ConnectResult }) => void = () => undefined;
    const pending = new Promise<{ ok: true; value: ConnectResult }>((resolve) => {
      resolveConnect = resolve;
    });
    const connect = vi.fn(() => pending);
    Object.defineProperty(window, 'berry', {
      configurable: true,
      value: {
        session: {
          connect,
          login: vi.fn(),
        },
      },
    });
    renderGate();

    const server = screen.getByLabelText('Server');
    fireEvent.change(server, { target: { value: 'https://music.example.tld' } });
    fireEvent.blur(server);
    expect(screen.getByText('Checking…')).toBeTruthy();
    const button = screen.getByRole('button', { name: 'Connect' }) as HTMLButtonElement;
    expect(button.disabled).toBe(false);

    fireEvent.click(button);
    await act(async () => {
      resolveConnect({ ok: true, value: connectResult });
      await pending;
    });

    expect(await screen.findByRole('heading', { name: 'Sign in' })).toBeTruthy();
    // One reachability request: the submit joined the in-flight check instead of racing it.
    expect(connect).toHaveBeenCalledTimes(1);
  });

  it('shows a login error outside the label and marks the password field described/invalid', async () => {
    Object.defineProperty(window, 'berry', {
      configurable: true,
      value: {
        session: {
          connect: vi.fn(async () => ({ ok: true as const, value: connectResult })),
          login: vi.fn(async () => ({
            ok: false as const,
            error: { code: 'invalid_credentials', status: 401, requestId: null },
          })),
        },
      },
    });
    renderGate();
    const server = screen.getByLabelText('Server');
    fireEvent.change(server, { target: { value: 'https://music.example.tld' } });
    fireEvent.blur(server);
    await screen.findByText(/Reachable/);
    fireEvent.click(screen.getByRole('button', { name: 'Connect' }));
    expect(await screen.findByRole('heading', { name: 'Sign in' })).toBeTruthy();

    fireEvent.change(screen.getByLabelText('Email'), { target: { value: 'owner@example.com' } });
    fireEvent.change(screen.getByLabelText('Password'), { target: { value: 'wrong' } });
    fireEvent.click(screen.getByRole('button', { name: 'Sign in' }));

    const alert = await screen.findByRole('alert');
    expect(alert.textContent).toContain('Email or password is wrong.');
    const password = screen.getByLabelText('Password');
    expect(password.getAttribute('aria-invalid')).toBe('true');
    const describedBy = password.getAttribute('aria-describedby');
    expect(describedBy).toBeTruthy();
    expect(document.getElementById(describedBy!)?.textContent).toContain('Email or password is wrong.');
    expect(password.closest('label')).toBeNull();
  });
});
