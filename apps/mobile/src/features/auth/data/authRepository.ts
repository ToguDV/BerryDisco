import { ApiClient } from '@/api/client';
import { apiConfig } from '@/core/config/apiConfig';
import { parseServerOrigin } from '@/core/config/serverOrigin';
import type { ServerOriginStore } from '@/core/config/serverStore';
import {
  failureMessage,
  failureOf,
  serverFailure,
  type ApiFailure,
} from '@/core/errors/apiFailure';
import type { TokenGate } from '@/core/http/tokenGate';
import { sessionKeys } from '@/core/storage/sessionKeys';
import { deviceIdentity } from '@/core/storage/deviceIdentity';
import type { SecretStore } from '@/core/storage/secretStore';
import type { Account, AuthSession } from '../domain/session';

type AuthTokensWire = {
  accessToken: string;
  refreshToken: string;
  expiresIn: number;
  user?: { id: string; email: string; displayName: string };
};

export type AuthRepositoryDeps = {
  api: ApiClient;
  tokens: TokenGate;
  store: SecretStore;
  serverStore: ServerOriginStore;
  now?: () => number;
  deviceName?: string;
  platform?: string;
};

/**
 * Every auth network call in the client.
 *
 * The three rules this class exists to keep, all of them security rules:
 *
 * 1. **Single-flight refresh.** `POST /auth/refresh` revokes the previous token, so two
 *    concurrent rotations look like token reuse and kill the family. `refreshAccessToken`
 *    memoises the promise: ten 401s produce one request.
 * 2. **The access token never leaves memory.** It goes into the gate, not into `AuthSession`,
 *    not into storage.
 * 3. **A rejected refresh ends the session; an unreachable one does not.** Only a 401 from
 *    `/auth/refresh` means the server has forgotten the token, so only that deletes it and
 *    fires `signedOut` (ADR-0007 §Session expiry, AC-06).
 *    A DNS failure, a timeout or a 5xx signs nobody out: the refresh token is kept, the
 *    in-memory access token is cleared, and the failure is remembered so `restore()` can
 *    report it instead of pretending the token was revoked.
 */
export class AuthRepository {
  private refreshInFlight: Promise<string | null> | null = null;
  /**
   * Why the last rotation failed, if it did. Never a token, never persisted: `restore()` throws
   * it so a cold start over a broken network shows "Server unreachable. Retry." rather than a
   * silent return to Login.
   */
  private lastRefreshFailure: ApiFailure | null = null;
  private readonly signedOutListeners = new Set<() => void>();
  private readonly now: () => number;
  /** When the access token in the gate expires, epoch ms. Never a token, never persisted. */
  private accessExpiresAt = 0;

  constructor(private readonly deps: AuthRepositoryDeps) {
    this.now = deps.now ?? (() => Date.now());
    deps.tokens.attach(() => this.refreshAccessToken());
  }

  onSignedOut(listener: () => void): () => void {
    this.signedOutListeners.add(listener);
    return () => this.signedOutListeners.delete(listener);
  }

  currentOrigin(): string | null {
    return this.deps.serverStore.get();
  }

  async readOrigin(): Promise<string | null> {
    return this.deps.serverStore.load();
  }

  /**
   * Points the client at a candidate address and proves it answers `GET /health`.
   * The origin is persisted only after the check passes, so a typo never replaces a working
   * server (AC-02).
   */
  async probe(address: string): Promise<void> {
    const parsed = parseServerOrigin(address);
    if (!parsed) throw inputFailure('That address is not a server URL.');
    const previous = this.deps.serverStore.get();
    this.deps.serverStore.setInMemory(parsed.origin);
    try {
      const health = await this.deps.api.request<{ status?: string }>('/health', {
        timeoutMs: apiConfig.connectTimeoutMs,
      });
      if (health?.status !== 'ok') throw serverFailure(0, null);
      await this.deps.serverStore.persist(parsed.origin);
    } catch (error) {
      this.deps.serverStore.setInMemory(previous);
      throw error;
    }
  }

  async login(email: string, password: string): Promise<AuthSession> {
    const deviceId = await deviceIdentity(this.deps.store);
    const response = await this.deps.api.request<AuthTokensWire>('/auth/login', {
      method: 'POST',
      body: {
        email,
        password,
        deviceId,
        deviceName: this.deps.deviceName ?? apiConfig.deviceName,
        platform: this.deps.platform ?? apiConfig.platform,
      },
    });
    return this.persistTokens(response);
  }

  /**
   * Restores a session after a cold start: stored origin + stored refresh token, one rotation,
   * then `GET /auth/me` for the display name.
   *
   * Answers null when there is nothing to restore. When the rotation itself fails it throws the
   * failure the rotation recorded — `invalid_grant` for a 401, a retryable transport or 5xx
   * failure otherwise — never a fabricated `invalid_grant`.
   */
  async restore(): Promise<AuthSession | null> {
    const origin = await this.deps.serverStore.load();
    const refreshToken = await this.deps.store.read(sessionKeys.refreshToken);
    if (!origin || !refreshToken) return null;
    const access = await this.refreshAccessToken();
    if (!access) throw this.lastRefreshFailure ?? serverFailure(0, null);
    const user = await this.deps.api.request<{
      id: string;
      email: string;
      displayName: string;
    }>('/auth/me');
    return { account: toAccount(user), accessExpiresAt: this.accessExpiresAt };
  }

  /**
   * Single-flight. Answers null on any failure; whether the stored token survives depends on
   * why the rotation failed (see `rotate`). Callers ask again next time.
   */
  refreshAccessToken(): Promise<string | null> {
    if (!this.refreshInFlight) {
      this.refreshInFlight = this.rotate().finally(() => {
        this.refreshInFlight = null;
      });
    }
    return this.refreshInFlight;
  }

  private async rotate(): Promise<string | null> {
    const refreshToken = await this.deps.store.read(sessionKeys.refreshToken);
    this.lastRefreshFailure = null;
    if (!refreshToken) {
      this.deps.tokens.clear();
      return null;
    }
    try {
      const response = await this.deps.api.request<AuthTokensWire>('/auth/refresh', {
        method: 'POST',
        body: { refreshToken },
      });
      await this.persistTokens(response);
      return response.accessToken;
    } catch (error) {
      const failure = failureOf(error);
      this.lastRefreshFailure = failure;
      // The contract reports a rejected token the only way it can: a 401 from `/auth/refresh`
      // (ADR-0007, ADR-0004 §Session expiry). That, and only that, ends the session.
      if (failure.kind === 'server' && failure.status === 401) {
        await this.revokeLocally();
        return null;
      }
      // Unreachable, timed out or a 5xx: the token is probably still good. Drop the stale access
      // token and keep the refresh token, so the next attempt is a real retry rather than a
      // fresh sign-in the user never asked for.
      this.deps.tokens.clear();
      return null;
    }
  }

  /** `POST /auth/logout`, best effort; the local session is cleared either way. */
  async logout(allDevices: boolean): Promise<void> {
    const refreshToken = await this.deps.store.read(sessionKeys.refreshToken);
    try {
      await this.deps.api.request<void>('/auth/logout', {
        method: 'POST',
        body: allDevices ? { allDevices: true } : { refreshToken },
      });
    } catch {
      // A logout that cannot reach the server still signs this device out; the token family is
      // revoked on the next successful request or by the user's other device.
    } finally {
      await this.clearSession();
    }
  }

  /** Forgets the server entirely: origin, refresh token and the in-memory access token. */
  async forgetServer(): Promise<void> {
    await this.clearSession();
    await this.deps.serverStore.clear();
  }

  async clearSession(): Promise<void> {
    this.deps.tokens.clear();
    this.accessExpiresAt = 0;
    await this.deps.store.delete(sessionKeys.refreshToken);
  }

  private async persistTokens(response: AuthTokensWire): Promise<AuthSession> {
    if (!response.refreshToken || !response.accessToken) throw serverFailure(0, null);
    await this.deps.store.write(sessionKeys.refreshToken, response.refreshToken);
    this.deps.tokens.setAccessToken(response.accessToken);
    const account = response.user ? toAccount(response.user) : null;
    if (!account) throw serverFailure(0, null);
    this.accessExpiresAt = this.now() + Math.max(0, response.expiresIn ?? 0) * 1000;
    return { account, accessExpiresAt: this.accessExpiresAt };
  }

  private async revokeLocally(): Promise<void> {
    this.deps.tokens.clear();
    await this.deps.store.delete(sessionKeys.refreshToken);
    for (const listener of [...this.signedOutListeners]) listener();
  }

}

function toAccount(user: { id: string; email: string; displayName: string }): Account {
  return { id: user.id, email: user.email, displayName: user.displayName };
}

function inputFailure(message: string): ApiFailure {
  return { kind: 'input', message };
}

export { failureMessage };
