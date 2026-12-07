import os from 'node:os';
import type { ServerInfo, User } from '@berrydisco/contracts';
import type { SessionState, ConnectResult, LoginInput, LogoutResult, ConnectInput } from '@berrydisco/contracts';
import { ApiClient, NetworkError, SignedOutError, type ApiErrorInfo } from './api-client.js';
import { ConfigStore, isUnencryptedRemote, normalizeServerUrl } from './config-store.js';
import { logger as defaultLogger, type Logger } from './logger.js';
import type { TokenStore } from './token-store.js';

function failure(error: unknown): ApiErrorInfo {
  if (error instanceof SignedOutError) {
    return { code: 'invalid_grant', status: 401, requestId: null, details: null };
  }
  if (error instanceof NetworkError) {
    return { code: error.code, status: null, requestId: null, details: null };
  }
  if (error instanceof Error && (error.message === 'invalid_url' || error.message === 'invalid_protocol' || error.message === 'empty_url')) {
    return { code: 'invalid_url', status: 400, requestId: null, details: { reason: error.message } };
  }
  return { code: 'internal_error', status: null, requestId: null, details: null };
}

export class SessionManager {
  private user: User | null = null;
  private serverInfo: ServerInfo | null = null;
  private mediaBaseUrl: string | null = null;
  private listeners = new Set<(state: SessionState) => void>();

  constructor(
    private readonly config: ConfigStore,
    private readonly tokenStore: TokenStore,
    readonly api: ApiClient,
    private readonly logger: Logger = defaultLogger,
  ) {
    this.api.onSignedOut = () => {
      this.user = null;
      this.serverInfo = null;
      this.emit();
    };
    this.api.onTokensRefreshed = (user) => {
      this.user = user;
      this.emit();
    };
  }

  async init(): Promise<void> {
    await this.config.init();
    await this.config.ensureDeviceId();
    await this.tokenStore.init();
    const serverUrl = this.config.serverUrl;
    if (!serverUrl) {
      this.emit();
      return;
    }
    try {
      await this.api.setServerUrl(serverUrl);
      this.user = await this.api.restore();
      if (this.user) {
        this.serverInfo = await this.fetchServerInfo();
      }
    } catch (error) {
      if (error instanceof SignedOutError) {
        this.logger.info('session.restore.signed_out');
        this.user = null;
        this.serverInfo = null;
      } else {
        // A network failure keeps the encrypted refresh token for the next launch; the renderer
        // shows the connection screen without losing the address. The reason used to be dropped
        // here, which made "signed out on launch" indistinguishable from "server was asleep".
        this.logger.warn('session.restore.failed', { err: error });
      }
    }
    this.emit();
  }

  get deviceId(): string {
    return this.config.deviceId;
  }

  get serverUrl(): string | null {
    return this.config.serverUrl;
  }

  get signedIn(): boolean {
    return this.user !== null;
  }

  state(): SessionState {
    return {
      signedIn: this.user !== null,
      serverUrl: this.config.serverUrl,
      user: this.user,
      serverInfo: this.serverInfo,
      deviceId: this.config.deviceId,
      encryptionAvailable: this.tokenStore.encryptionAvailable(),
      mediaBaseUrl: this.mediaBaseUrl,
    };
  }

  setMediaBaseUrl(url: string): void {
    this.mediaBaseUrl = url;
    this.emit();
  }

  onChange(listener: (state: SessionState) => void): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  emit(): void {
    const state = this.state();
    for (const listener of this.listeners) listener(state);
  }

  private async fetchServerInfo(): Promise<ServerInfo | null> {
    try {
      const response = await this.api.request<ServerInfo>('getServerInfo');
      if (response.error) {
        this.logger.warn('session.server_info.failed', {
          status: response.error.status,
          code: response.error.code,
        });
        return null;
      }
      return response.data;
    } catch (error) {
      this.logger.warn('session.server_info.failed', { err: error });
      return null;
    }
  }

  async connect(input: ConnectInput): Promise<{ ok: true; value: ConnectResult } | { ok: false; error: ApiErrorInfo }> {
    let serverUrl: string;
    try {
      serverUrl = normalizeServerUrl(input.serverUrl);
    } catch (error) {
      return { ok: false, error: failure(error) };
    }
    try {
      const health = await ApiClient.health(serverUrl);
      await this.config.setServerUrl(serverUrl);
      this.emit();
      return {
        ok: true,
        value: { serverUrl, health, unencrypted: isUnencryptedRemote(serverUrl) },
      };
    } catch (error) {
      return { ok: false, error: failure(error) };
    }
  }

  async login(input: LoginInput): Promise<{ ok: true; value: SessionState } | { ok: false; error: ApiErrorInfo }> {
    let serverUrl: string;
    try {
      serverUrl = input.serverUrl ? normalizeServerUrl(input.serverUrl) : (this.config.serverUrl ?? '');
      if (!serverUrl) throw new Error('invalid_url');
    } catch (error) {
      return { ok: false, error: failure(error) };
    }
    try {
      const changedServer = this.api.baseUrl !== null && this.api.baseUrl !== serverUrl;
      await this.api.setServerUrl(serverUrl, { clearStoredTokens: changedServer });
      await this.config.setServerUrl(serverUrl);
      const result = await ApiClient.login(serverUrl, {
        email: input.email,
        password: input.password,
        deviceId: this.config.deviceId,
        deviceName: os.hostname().slice(0, 100) || 'Desktop',
      });
      if (!result.ok) return { ok: false, error: result.error };
      await this.api.applyTokens(result.tokens);
      this.user = result.tokens.user;
      this.serverInfo = await this.fetchServerInfo();
      this.emit();
      return { ok: true, value: this.state() };
    } catch (error) {
      return { ok: false, error: failure(error) };
    }
  }

  async logout(allDevices: boolean): Promise<{ ok: true; value: LogoutResult } | { ok: false; error: ApiErrorInfo }> {
    let remoteError: ApiErrorInfo | null = null;
    try {
      await this.api.prepareAccess();
      const response = await this.api.request('logout', {
        method: 'POST',
        body: {
          refreshToken: this.api.refreshTokenForLogout ?? undefined,
          allDevices,
        },
      });
      if (response.error && response.error.code !== 'invalid_grant') remoteError = response.error;
    } catch (error) {
      if (error instanceof NetworkError) {
        remoteError = { code: error.code, status: null, requestId: null, details: null };
      } else if (error instanceof SignedOutError) {
        remoteError = { code: 'invalid_grant', status: 401, requestId: null, details: null };
      }
      this.logger.info('session.logout.remote_failed', { code: remoteError?.code ?? 'internal_error' });
      // A signed-out or unreachable server still signs out locally.
    }
    await this.api.wipe();
    this.user = null;
    this.serverInfo = null;
    this.emit();
    return { ok: true, value: { remoteError } };
  }
}
