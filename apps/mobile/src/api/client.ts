import { apiConfig } from '@/core/config/apiConfig';
import { apiBaseUrlOf } from '@/core/config/serverOrigin';
import {
  isErrorCode,
  serverFailure,
  type ApiFailure,
  type ErrorCode,
  type ServerFailure,
} from '@/core/errors/apiFailure';
import type { TokenGate } from '@/core/http/tokenGate';

export type HttpMethod = 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE' | 'HEAD';

export type QueryValue = string | number | boolean | null | undefined;

export type RequestOptions = {
  method?: HttpMethod;
  query?: Record<string, QueryValue>;
  body?: unknown;
  signal?: AbortSignal;
  /** Overrides the 30 s receive budget (uploads use their own). */
  timeoutMs?: number;
  /** Extra headers. `Authorization` is added here and cannot be overridden. */
  headers?: Record<string, string>;
};

export type ApiClientDeps = {
  /** The connected server's origin, or null before a server is chosen. */
  origin: () => string | null;
  tokens: TokenGate;
  fetchImpl?: typeof fetch;
};

/**
 * One HTTP client for the whole app.
 *
 * It owns four rules that the screens must not re-implement:
 *
 * 1. **Bearer header.** Added from the in-memory gate; nothing else may set `Authorization`.
 * 2. **Single refresh on `token_expired`.** A 401 whose body says `token_expired`, on a path
 *    that is not `/auth/`, asks the gate to rotate once and replays the request once. Ten
 *    concurrent 401s join the same rotation because the rotation is single-flight upstream.
 * 3. **Never show the server's message.** Failures are thrown as `ApiFailure` values and the
 *    copy comes from `failureMessage`.
 * 4. **One timeout.** A request that stops answering is a `NetworkFailure`, not a hang.
 */
export class ApiClient {
  private readonly fetchImpl: typeof fetch;

  constructor(private readonly deps: ApiClientDeps) {
    this.fetchImpl = deps.fetchImpl ?? ((input, init) => fetch(input, init));
  }

  get baseUrl(): string {
    return apiBaseUrlOf(this.deps.origin()) ?? '';
  }

  /** Absolute URL for a contract path (`/tracks`), with the `/api/v1` prefix applied. */
  url(path: string, query?: Record<string, QueryValue>): string {
    const base = this.baseUrl || 'http://unconfigured.invalid/api/v1';
    const url = new URL(`${base}${path}`);
    for (const [key, value] of Object.entries(query ?? {})) {
      if (value === undefined || value === null) continue;
      url.searchParams.set(key, String(value));
    }
    return url.toString();
  }

  async request<T>(path: string, options: RequestOptions = {}): Promise<T> {
    const response = await this.send(path, options, 'json');
    if (response.status === 204) return undefined as T;
    const text = response.text;
    if (!text) return undefined as T;
    try {
      return JSON.parse(text) as T;
    } catch {
      throw serverFailure(response.status, null, { requestId: response.requestId });
    }
  }

  /**
   * Bytes for an authenticated image. `null` is the answer for "no cover art" (`no_cover`,
   * 404): a placeholder, not a failure, and never retried.
   */
  async bytes(path: string, options: RequestOptions = {}): Promise<{ bytes: Uint8Array; contentType: string } | null> {
    let response: Awaited<ReturnType<ApiClient['send']>>;
    try {
      response = await this.send(path, { ...options, method: options.method ?? 'GET' }, 'bytes');
    } catch (error) {
      // `no_cover` is a 404 and an answer: the caller renders a monogram, it does not retry.
      if (isServerFailure(error) && error.status === 404) return null;
      throw error;
    }
    if (response.status === 404) return null;
    return {
      bytes: response.bytes ?? new Uint8Array(),
      contentType: response.headers.get('content-type') ?? 'application/octet-stream',
    };
  }

  private async send(
    path: string,
    options: RequestOptions,
    mode: 'json' | 'bytes',
    retried = false,
  ): Promise<{
    status: number;
    text: string;
    bytes: Uint8Array | null;
    headers: Headers;
    requestId?: string;
  }> {
    const url = this.url(path, options.query);
    const headers: Record<string, string> = {
      Accept: mode === 'bytes' ? '*/*' : 'application/json',
      ...(options.body === undefined ? {} : { 'Content-Type': 'application/json' }),
      ...options.headers,
    };
    const access = this.deps.tokens.accessToken;
    if (access) headers.Authorization = `Bearer ${access}`;

    const controller = new AbortController();
    const timeout = setTimeout(
      () => controller.abort(),
      options.timeoutMs ?? apiConfig.receiveTimeoutMs,
    );
    const abort = () => controller.abort();
    options.signal?.addEventListener('abort', abort);

    let response: Response;
    try {
      response = await this.fetchImpl(url, {
        method: options.method ?? 'GET',
        headers,
        body: options.body === undefined ? undefined : JSON.stringify(options.body),
        signal: controller.signal,
      });
    } catch {
      const aborted = controller.signal.aborted;
      throw {
        kind: 'network',
        host: safeHost(url),
        ...(aborted ? { aborted: true } : {}),
      } as ApiFailure & { aborted?: boolean };
    } finally {
      clearTimeout(timeout);
      options.signal?.removeEventListener('abort', abort);
    }

    const text = mode === 'bytes' && response.ok ? '' : await response.text();
    const parsed = parseError(text);
    const requestId = parsed?.requestId ?? response.headers.get('x-request-id') ?? undefined;

    if (response.status === 401 && !retried && !path.includes('/auth/')) {
      // Only an expired access token is refreshable. `invalid_grant` and `unauthorized` mean
      // the session is over; the auth layer ends it, the transport does not retry.
      if (parsed?.code === 'token_expired' && this.deps.tokens.canRefresh) {
        const rotated = await this.deps.tokens.rotate();
        if (rotated) return this.send(path, options, mode, true);
      }
    }

    if (!response.ok) {
      throw serverFailure(response.status, parsed?.code ?? null, {
        requestId,
        details: parsed?.details ?? {},
      });
    }

    if (mode === 'bytes') {
      const buffer = await response.arrayBuffer();
      return {
        status: response.status,
        text: '',
        bytes: new Uint8Array(buffer),
        headers: response.headers,
        requestId,
      };
    }

    return { status: response.status, text, bytes: null, headers: response.headers, requestId };
  }
}

function safeHost(url: string): string | undefined {
  try {
    return new URL(url).host;
  } catch {
    return undefined;
  }
}

type ErrorEnvelope = {
  code: ErrorCode | null;
  requestId?: string;
  details: Record<string, unknown>;
};

/** Reads `{ error: { code, requestId, details } }` without trusting its shape. */
export function parseError(text: string): ErrorEnvelope | null {
  if (!text) return null;
  // A body longer than the cap is not one this client wrote a mapping for; the Flutter client
  // drew the same line so a hijacked or proxied HTML error page cannot be mistaken for a code.
  if (text.length > apiConfig.telemetry.maxErrorBodyChars) return null;
  let value: unknown;
  try {
    value = JSON.parse(text);
  } catch {
    return null;
  }
  if (!value || typeof value !== 'object' || !('error' in value)) return null;
  const error = (value as { error?: unknown }).error;
  if (!error || typeof error !== 'object') return null;
  const record = error as { code?: unknown; requestId?: unknown; details?: unknown };
  const details =
    record.details && typeof record.details === 'object'
      ? (record.details as Record<string, unknown>)
      : {};
  return {
    code: isErrorCode(record.code) ? record.code : null,
    ...(typeof record.requestId === 'string' ? { requestId: record.requestId } : {}),
    details,
  };
}

/** Narrows a thrown `ServerFailure` whose code is known. */
export function isServerFailure(failure: unknown): failure is ServerFailure {
  return Boolean(failure && typeof failure === 'object' && (failure as ApiFailure).kind === 'server');
}
