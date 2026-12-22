import { z } from 'zod';
import type { AuthTokens, User } from '@berrydisco/contracts';
import { healthSchema, type Health } from '@berrydisco/contracts';
import {
  apiPathFor,
  apiQuery,
  type NeedsPathParams,
  type OperationId,
  type PathParamsFor,
  type QueryValues,
  type ResolvedApiPath,
} from './api-paths.g.js';
import { logger as defaultLogger, type Logger } from './logger.js';
import type { TokenStore } from './token-store.js';

/**
 * The API client.
 *
 * Every URL this process requests is built by `apiPath`/`apiPathFor` from
 * `apps/desktop/src/main/api-paths.g.ts`, which is generated from `docs/api/openapi.yaml`
 * (ADR-0014). There is deliberately no `'/api/v1/…'` literal left in this file: a route the
 * document does not have is a TypeScript error here, not a `404` at runtime, and
 * `api-paths.test.ts` fails if a literal comes back.
 */

const DEFAULT_TIMEOUT_MS = 20_000;

const userSchema = z
  .object({
    id: z.string(),
    email: z.string(),
    displayName: z.string(),
    createdAt: z.string(),
    lastLoginAt: z.string().nullable().optional(),
  })
  .passthrough();

const tokenResponseSchema = z
  .object({
    accessToken: z.string().min(10),
    tokenType: z.literal('Bearer').optional(),
    expiresIn: z.number().int().positive(),
    refreshToken: z.string().min(10),
    refreshExpiresIn: z.number().int().positive().optional(),
    user: userSchema,
  })
  .passthrough();

const errorEnvelopeSchema = z.object({
  error: z
    .object({
      code: z.string(),
      message: z.string().optional(),
      details: z.record(z.string(), z.unknown()).optional(),
      requestId: z.string().optional(),
    })
    .passthrough(),
});

export interface ApiErrorInfo {
  code: string;
  status: number | null;
  requestId: string | null;
  details: Record<string, unknown> | null;
}

export interface ApiResponse<T = unknown> {
  status: number;
  data: T | null;
  error: ApiErrorInfo | null;
  etag: string | null;
  notModified: boolean;
  /**
   * `Retry-After` in milliseconds, absolute-to-now, when the server sent one.
   * The upload engine paces on this instead of guessing (API.md §11: honour it).
   */
  retryAfterMs: number | null;
}

export interface RequestOptions {
  method?: 'GET' | 'POST' | 'PATCH' | 'DELETE' | 'PUT' | 'HEAD';
  body?: unknown;
  headers?: Record<string, string>;
  timeoutMs?: number;
  retryAuth?: boolean;
  /** Aborts the request. `Stop all` uses one controller for every in-flight call. */
  signal?: AbortSignal;
  /** Query parameters, encoded by `apiQuery`. */
  query?: QueryValues;
}

/** The options of one operation: its path parameters are typed by its template. */
export type ApiOptions<Id extends OperationId> = RequestOptions & { params?: PathParamsFor<Id> };

/**
 * The trailing arguments of `request`: a documented operation with a `{param}` in its template
 * cannot be called without one, so a forgotten id is a type error rather than `/uploads//chunks/0`.
 *
 * Distributive over `Id` on purpose: an explicit type argument (`request<ImportJobList>(…)`) leaves
 * `Id` at its default, which is the whole union, and a union of argument tuples must still allow
 * the operations that take none.
 */
export type ApiArgs<Id extends OperationId> = Id extends OperationId
  ? NeedsPathParams<Id> extends true
    ? [options: ApiOptions<Id> & { params: PathParamsFor<Id> }]
    : [options?: ApiOptions<Id>]
  : never;

export class NetworkError extends Error {
  readonly code: string;

  constructor(code = 'network_unreachable') {
    super(code);
    this.name = 'NetworkError';
    this.code = code;
  }
}

/** The caller aborted the request (upload "Stop all"); not a network failure. */
export class AbortedError extends Error {
  constructor() {
    super('aborted');
    this.name = 'AbortedError';
  }
}

export class SignedOutError extends Error {
  constructor() {
    super('invalid_grant');
    this.name = 'SignedOutError';
  }
}

function retryAfterMsOf(raw: string | null, now: number): number | null {
  if (!raw) return null;
  const seconds = Number(raw);
  if (Number.isFinite(seconds)) return Math.max(0, Math.round(seconds * 1000));
  const at = Date.parse(raw);
  return Number.isNaN(at) ? null : Math.max(0, at - now);
}

function statusCode(status: number): string {
  if (status === 400) return 'invalid_request';
  if (status === 401) return 'unauthorized';
  if (status === 403) return 'forbidden';
  if (status === 404) return 'not_found';
  if (status === 409) return 'conflict';
  if (status === 413) return 'payload_too_large';
  if (status === 415) return 'unsupported_codec';
  if (status === 422) return 'validation_failed';
  if (status === 429) return 'rate_limited';
  if (status === 500) return 'internal_error';
  if (status === 503) return 'service_unavailable';
  return 'internal_error';
}

async function parseError(response: Response): Promise<ApiErrorInfo> {
  const text = await response.text().catch(() => '');
  let code = statusCode(response.status);
  let requestId: string | null = response.headers.get('x-request-id');
  let details: Record<string, unknown> | null = null;
  if (text) {
    try {
      const parsed = errorEnvelopeSchema.safeParse(JSON.parse(text));
      if (parsed.success) {
        code = parsed.data.error.code;
        requestId = parsed.data.error.requestId ?? requestId;
        details = parsed.data.error.details ?? null;
      }
    } catch {
      // Not JSON: keep the status-derived code.
    }
  }
  return { code, status: response.status, requestId, details };
}

function authTokensFrom(parsed: z.infer<typeof tokenResponseSchema>): AuthTokens {
  return {
    accessToken: parsed.accessToken,
    tokenType: 'Bearer',
    expiresIn: parsed.expiresIn,
    refreshToken: parsed.refreshToken,
    refreshExpiresIn: parsed.refreshExpiresIn ?? 2_592_000,
    user: parsed.user as User,
  };
}

interface EtagEntry {
  etag: string;
  body: unknown;
}

/**
 * The only component that knows the access token. Every renderer request, upload
 * chunk and stream passes through here, which is what makes refresh single-flight:
 * there is exactly one mutex per process.
 */
export class ApiClient {
  private serverUrl: string | null = null;
  private accessToken: string | null = null;
  private accessExpiresAt = 0;
  private refreshToken: string | null = null;
  private refreshInFlight: Promise<AuthTokens> | null = null;
  private signedOut = false;
  private readonly etagCache = new Map<string, EtagEntry>();
  onSignedOut: (() => void) | null = null;
  onTokensRefreshed: ((user: User) => void) | null = null;

  constructor(
    private readonly tokenStore: TokenStore,
    private readonly logger: Logger = defaultLogger,
  ) {}

  get baseUrl(): string | null {
    return this.serverUrl;
  }

  get hasCredentials(): boolean {
    return Boolean(this.accessToken || this.refreshToken);
  }

  get refreshTokenForLogout(): string | null {
    return this.refreshToken;
  }

  async setServerUrl(serverUrl: string, options: { clearStoredTokens?: boolean } = {}): Promise<void> {
    const changed = this.serverUrl !== null && this.serverUrl !== serverUrl;
    this.serverUrl = serverUrl;
    if (!changed && !options.clearStoredTokens) return;
    this.accessToken = null;
    this.accessExpiresAt = 0;
    this.refreshToken = null;
    this.refreshInFlight = null;
    this.signedOut = false;
    this.etagCache.clear();
    if (options.clearStoredTokens || changed) await this.tokenStore.clear();
  }

  async applyTokens(tokens: AuthTokens): Promise<void> {
    this.accessToken = tokens.accessToken;
    this.accessExpiresAt = Date.now() + tokens.expiresIn * 1000;
    this.refreshToken = tokens.refreshToken;
    this.signedOut = false;
    await this.tokenStore.save(tokens.refreshToken);
  }

  clearEtagCache(): void {
    this.etagCache.clear();
  }

  async restore(): Promise<User | null> {
    if (!this.serverUrl) return null;
    this.refreshToken = await this.tokenStore.load();
    if (!this.refreshToken) return null;
    const tokens = await this.refreshOnce();
    return tokens.user;
  }

  async wipe(): Promise<void> {
    this.accessToken = null;
    this.accessExpiresAt = 0;
    this.refreshToken = null;
    this.etagCache.clear();
    await this.tokenStore.clear();
    if (!this.signedOut) {
      this.signedOut = true;
      this.onSignedOut?.();
    }
  }

  async prepareAccess(): Promise<void> {
    await this.ensureAccess();
  }

  private async ensureAccess(): Promise<void> {
    if (this.accessToken && this.accessExpiresAt > Date.now() + 30_000) return;
    if (!this.refreshToken) {
      this.refreshToken = await this.tokenStore.load();
    }
    if (!this.refreshToken) throw new SignedOutError();
    await this.refreshOnce();
  }

  private refreshOnce(): Promise<AuthTokens> {
    if (!this.refreshInFlight) {
      this.refreshInFlight = this.performRefresh().finally(() => {
        this.refreshInFlight = null;
      });
    }
    return this.refreshInFlight;
  }

  private async performRefresh(): Promise<AuthTokens> {
    const refreshToken = this.refreshToken;
    if (!refreshToken || !this.serverUrl) throw new SignedOutError();
    let response: Response;
    try {
      response = await fetch(`${this.serverUrl}${apiPathFor('refreshToken')}`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', accept: 'application/json' },
        body: JSON.stringify({ refreshToken }),
        signal: AbortSignal.timeout(DEFAULT_TIMEOUT_MS),
      });
    } catch (error) {
      // The reason a session did not come back used to be discarded here; the renderer only saw
      // "connection failed" on the next screen. The message is not logged, only the class.
      this.logger.debug('auth.refresh.unreachable', { err: error });
      throw new NetworkError();
    }
    if (!response.ok) {
      if (response.status === 401) {
        this.logger.warn('auth.refresh.rejected', { status: response.status });
        await this.wipe();
        throw new SignedOutError();
      }
      this.logger.warn('auth.refresh.failed', { status: response.status });
      throw new NetworkError();
    }
    const body = await response.json().catch(() => null);
    const parsed = tokenResponseSchema.safeParse(body);
    if (!parsed.success) {
      this.logger.warn('auth.refresh.invalid_response', { status: response.status });
      throw new NetworkError('invalid_refresh_response');
    }
    const tokens = authTokensFrom(parsed.data);
    await this.applyTokens(tokens);
    this.onTokensRefreshed?.(tokens.user);
    return tokens;
  }

  private urlFor(operation: OperationId, params: Record<string, string | number> = {}, query?: QueryValues): string {
    if (!this.serverUrl) throw new NetworkError('server_unconfigured');
    return `${this.serverUrl}${apiPathFor(operation, params)}${query ? apiQuery(query) : ''}`;
  }

  /** Authenticated `fetch`, with the single refresh-retry every caller shares. */
  private async send(url: string, options: RequestOptions): Promise<Response> {
    await this.ensureAccess();
    const method = options.method ?? 'GET';
    const headers = new Headers(options.headers);
    headers.set('accept', 'application/json');
    headers.set('authorization', `Bearer ${this.accessToken ?? ''}`);
    let body: BodyInit | undefined;
    if (options.body !== undefined) {
      if (options.body instanceof Uint8Array) {
        body = (options.body as RequestInit['body']) ?? undefined;
        if (!headers.has('content-type')) headers.set('content-type', 'application/octet-stream');
      } else {
        body = JSON.stringify(options.body);
        headers.set('content-type', 'application/json');
      }
    }
    const attempt = async (): Promise<Response> => {
      const timeout = AbortSignal.timeout(options.timeoutMs ?? DEFAULT_TIMEOUT_MS);
      const signal = options.signal ? AbortSignal.any([timeout, options.signal]) : timeout;
      try {
        return await fetch(url, { method, headers, body, signal });
      } catch (error) {
        // An abort is the caller's decision, not a network failure: retrying it
        // is how a cancelled upload would come back to life.
        if (options.signal?.aborted) throw new AbortedError();
        this.logger.debug('api.request.unreachable', { method, err: error });
        throw new NetworkError();
      }
    };

    let response = await attempt();
    if (response.status === 401 && options.retryAuth !== false) {
      const code = await parseError(response.clone());
      if (code.code === 'token_expired') {
        await this.refreshOnce();
        headers.set('authorization', `Bearer ${this.accessToken ?? ''}`);
        response = await attempt();
        if (response.status === 401) {
          this.logger.warn('auth.session.ended', { method, code: 'token_expired' });
          await this.wipe();
          throw new SignedOutError();
        }
      } else if (code.code === 'unauthorized' || code.code === 'invalid_grant') {
        // The access token was rejected for a reason refresh cannot fix.
        this.logger.warn('auth.session.ended', { method, code: code.code });
        await this.wipe();
        throw new SignedOutError();
      }
    }
    return response;
  }

  /**
   * Raw fetch for the loopback media proxy; consumes the body only on errors.
   *
   * `streamTrack` and `headTrackStream` are two documented operations for one path, because the
   * document lists the `HEAD` explicitly (`exposeHeadRoutes: false` on the server).
   */
  async fetchMedia(
    operation:
      | 'streamTrack'
      | 'headTrackStream'
      | 'getTrackCover'
      | 'getArtistImage'
      | 'getAlbumCover',
    id: string,
    headers: Record<string, string>,
    method: 'GET' | 'HEAD' = 'GET',
  ): Promise<Response> {
    const params: Record<string, string> =
      operation === 'getArtistImage'
        ? { artistId: id }
        : operation === 'getAlbumCover'
          ? { albumId: id }
          : { trackId: id };
    return this.send(this.urlFor(operation, params), { method, headers, timeoutMs: 30_000 });
  }

  async request<T = unknown, Id extends OperationId = OperationId>(
    operation: Id,
    ...args: ApiArgs<Id>
  ): Promise<ApiResponse<T>> {
    const options = ((args as [ApiOptions<Id>?])[0] ?? {}) as ApiOptions<Id>;
    const params = (options.params ?? {}) as Record<string, string | number>;
    return this.exchange<T>(this.urlFor(operation, params, options.query), options);
  }

  /**
   * The renderer's `api.request` over IPC, with its path already matched against the generated
   * route table (`resolveApiPath` in `ipc.ts`): a path the document does not have never gets here.
   */
  async requestResolved<T = unknown>(resolved: ResolvedApiPath, options: RequestOptions = {}): Promise<ApiResponse<T>> {
    const url = this.urlFor(resolved.operation, resolved.params);
    return this.exchange<T>(`${url}${resolved.search}`, options);
  }

  private async exchange<T>(url: string, options: RequestOptions): Promise<ApiResponse<T>> {
    const method = options.method ?? 'GET';
    const cacheKey = `${method} ${url}`;
    const cacheable = method === 'GET';
    const cached = cacheable ? this.etagCache.get(cacheKey) : undefined;
    const headers = { ...options.headers };
    if (cached) headers['if-none-match'] = cached.etag;

    const response = await this.send(url, { ...options, headers });
    const etag = response.headers.get('etag');
    const retryAfterMs = retryAfterMsOf(response.headers.get('retry-after'), Date.now());

    if (response.status === 304) {
      if (cached) {
        return {
          status: 200,
          data: cached.body as T,
          error: null,
          etag: cached.etag,
          notModified: true,
          retryAfterMs,
        };
      }
      return { status: 304, data: null, error: null, etag, notModified: true, retryAfterMs };
    }

    if (!response.ok) {
      const error = await parseError(response);
      return { status: response.status, data: null, error, etag, notModified: false, retryAfterMs };
    }

    const text = await response.text().catch(() => '');
    let data: unknown = null;
    if (text) {
      try {
        data = JSON.parse(text);
      } catch {
        data = null;
      }
    }

    if (cacheable && etag) {
      this.etagCache.set(cacheKey, { etag, body: data });
      if (this.etagCache.size > 250) {
        const first = this.etagCache.keys().next().value;
        if (first) this.etagCache.delete(first);
      }
    }
    if (!cacheable && response.status < 400) {
      this.etagCache.clear();
    }

    return {
      status: response.status,
      data: data as T,
      error: null,
      etag,
      notModified: false,
      retryAfterMs,
    };
  }

  static async health(serverUrl: string): Promise<Health> {
    let response: Response;
    try {
      response = await fetch(`${serverUrl}${apiPathFor('getHealth')}`, {
        headers: { accept: 'application/json' },
        signal: AbortSignal.timeout(2_000),
      });
    } catch (error) {
      defaultLogger.debug('health.unreachable', { err: error });
      throw new NetworkError();
    }
    if (!response.ok) throw new NetworkError('health_unavailable');
    const parsed = healthSchema.safeParse(await response.json().catch(() => null));
    if (!parsed.success) throw new NetworkError('invalid_health_response');
    return parsed.data;
  }

  static async login(
    serverUrl: string,
    input: { email: string; password: string; deviceId: string; deviceName: string },
  ): Promise<{ ok: true; tokens: AuthTokens } | { ok: false; error: ApiErrorInfo }> {
    let response: Response;
    try {
      response = await fetch(`${serverUrl}${apiPathFor('login')}`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', accept: 'application/json' },
        body: JSON.stringify({
          email: input.email,
          password: input.password,
          deviceId: input.deviceId,
          deviceName: input.deviceName,
          platform: 'desktop',
        }),
        signal: AbortSignal.timeout(DEFAULT_TIMEOUT_MS),
      });
    } catch (error) {
      defaultLogger.debug('auth.login.unreachable', { err: error });
      throw new NetworkError();
    }
    if (!response.ok) {
      return { ok: false, error: await parseError(response) };
    }
    const parsed = tokenResponseSchema.safeParse(await response.json().catch(() => null));
    if (!parsed.success) {
      defaultLogger.warn('auth.login.invalid_response', { status: response.status });
      return { ok: false, error: { code: 'internal_error', status: 500, requestId: null, details: null } };
    }
    return { ok: true, tokens: authTokensFrom(parsed.data) };
  }
}
