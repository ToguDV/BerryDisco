import type { ApiMethod, ApiRequestInput, ApiResult } from '@berrydisco/contracts';
import { QueryError } from './errors';

export interface RequestExtras {
  idempotencyKey?: string;
}

export async function request<T>(
  method: ApiMethod,
  path: string,
  body?: unknown,
  extras: RequestExtras = {},
): Promise<T> {
  const input: ApiRequestInput = { method, path };
  if (body !== undefined) input.body = body;
  if (extras.idempotencyKey) input.idempotencyKey = extras.idempotencyKey;
  const result: ApiResult<T> = await window.berry.api.request<T>(input);
  if (!result.ok) {
    throw new QueryError(
      result.error.code,
      result.error.status,
      result.error.requestId,
      result.error.details ?? null,
    );
  }
  return result.data;
}

export function get<T>(path: string): Promise<T> {
  return request<T>('GET', path);
}

export function queryString(params: Record<string, string | number | boolean | null | undefined>): string {
  const search = new URLSearchParams();
  for (const [key, value] of Object.entries(params)) {
    if (value === undefined || value === null || value === '') continue;
    search.set(key, String(value));
  }
  const encoded = search.toString();
  return encoded ? `?${encoded}` : '';
}

export interface Page<T> {
  items: T[];
  nextCursor: string | null;
  total?: number;
}

export function newIdempotencyKey(): string {
  return crypto.randomUUID();
}
