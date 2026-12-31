/**
 * Thin client for the operator-run slskd companion (ADR-0031).
 *
 * BerryDisco never speaks the Soulseek protocol itself: slskd owns the network connection and
 * its transfer database is a disposable cache. This client only calls the small API surface the
 * acquisition flow uses. Outbound requests are deliberately defensive — no redirects (an API
 * key must never follow a redirect off the configured host), bounded timeouts, a bounded
 * response body, and messages that never echo the URL, the API key or the upstream body.
 */
import { z } from 'zod';

export class SoulseekUnavailableError extends Error {
  constructor(
    readonly reason: 'network' | 'timeout' | 'http_status' | 'invalid_response' | 'response_too_large' | 'redirect',
    message = 'The Soulseek companion is unavailable.',
  ) {
    super(message);
    this.name = 'SoulseekUnavailableError';
  }
}

export interface SlskdSearchFile {
  filename: string;
  size: number;
  extension?: string | null;
  bitRate?: number | null;
  bitDepth?: number | null;
  length?: number | null;
  sampleRate?: number | null;
  isVariableBitRate?: boolean | null;
}

export interface SlskdSearchResponse {
  username: string;
  hasFreeUploadSlot: boolean;
  queueLength: number | null;
  uploadSpeed: number | null;
  files: SlskdSearchFile[];
}

export interface SlskdSearchState {
  id: string;
  query: string;
  isComplete: boolean;
  responses: SlskdSearchResponse[];
}

export interface SlskdTransfer {
  id: string;
  batchId: string | null;
  username: string;
  filename: string;
  size: number;
  state: string;
  bytesTransferred: number;
  percentComplete: number | null;
  placeInQueue: number | null;
  exception: string | null;
}

export interface SoulseekEnqueueResult {
  enqueued: boolean;
  failures: { filename: string; message: string }[];
}

export interface SoulseekClient {
  startSearch(input: { id: string; query: string; timeoutSec?: number }): Promise<SlskdSearchState>;
  getSearch(id: string): Promise<SlskdSearchState | null>;
  enqueueDownload(input: {
    batchId: string;
    searchId: string;
    username: string;
    filename: string;
    sizeBytes: number;
  }): Promise<SoulseekEnqueueResult>;
  listDownloads(): Promise<SlskdTransfer[]>;
  cancelDownload(input: { username: string; transferId: string }): Promise<void>;
}

const fileSchema = z
  .object({
    filename: z.string(),
    size: z.number(),
    extension: z.string().nullable().optional(),
    bitRate: z.number().nullable().optional(),
    bitDepth: z.number().nullable().optional(),
    length: z.number().nullable().optional(),
    sampleRate: z.number().nullable().optional(),
    isVariableBitRate: z.boolean().nullable().optional(),
  })
  .passthrough();

const responseSchema = z
  .object({
    username: z.string(),
    hasFreeUploadSlot: z.boolean().optional().default(false),
    queueLength: z.number().nullable().optional().default(null),
    uploadSpeed: z.number().nullable().optional().default(null),
    files: z.array(fileSchema).optional().default([]),
  })
  .passthrough();

const searchSchema = z
  .object({
    id: z.string(),
    searchText: z.string().optional().default(''),
    isComplete: z.boolean().optional(),
    state: z.string().optional(),
    endedAt: z.string().nullable().optional(),
    responses: z.array(responseSchema).optional().default([]),
  })
  .passthrough();

const enqueueResponseSchema = z
  .object({
    batch: z.unknown().optional(),
    failures: z
      .array(z.object({ filename: z.string(), message: z.string() }).passthrough())
      .optional()
      .default([]),
  })
  .passthrough();

const transferSchema = z
  .object({
    id: z.string(),
    batchId: z.string().uuid().nullable().optional(),
    username: z.string(),
    filename: z.string(),
    size: z.number(),
    state: z.string(),
    bytesTransferred: z.number().optional().default(0),
    percentComplete: z.number().nullable().optional().default(null),
    placeInQueue: z.number().nullable().optional().default(null),
    exception: z.string().nullable().optional().default(null),
  })
  .passthrough();

const downloadUserSchema = z
  .object({
    username: z.string(),
    directories: z
      .array(
        z
          .object({ files: z.array(transferSchema).optional().default([]) })
          .passthrough(),
      )
      .optional()
      .default([]),
  })
  .passthrough();

export interface SlskdClientOptions {
  baseUrl: string;
  apiKey?: string;
  timeoutMs?: number;
  /** Test seam; production uses the global fetch. */
  fetchImpl?: typeof fetch;
  maxResponseBytes?: number;
}

const DEFAULT_TIMEOUT_MS = 15_000;
const MAX_RESPONSE_BYTES = 8 * 1024 * 1024;

function searchComplete(parsed: z.infer<typeof searchSchema>): boolean {
  if (typeof parsed.isComplete === 'boolean') return parsed.isComplete;
  if (parsed.endedAt) return true;
  if (parsed.state) {
    const state = parsed.state.toLowerCase();
    return state.includes('completed') || state.includes('complete');
  }
  return false;
}

function mapSearch(parsed: z.infer<typeof searchSchema>): SlskdSearchState {
  return {
    id: parsed.id,
    query: parsed.searchText,
    isComplete: searchComplete(parsed),
    responses: parsed.responses.map((response) => ({
      username: response.username,
      hasFreeUploadSlot: response.hasFreeUploadSlot,
      queueLength: response.queueLength,
      uploadSpeed: response.uploadSpeed,
      files: response.files.map((file) => ({
        filename: file.filename,
        size: file.size,
        extension: file.extension ?? null,
        bitRate: file.bitRate ?? null,
        bitDepth: file.bitDepth ?? null,
        length: file.length ?? null,
        sampleRate: file.sampleRate ?? null,
        isVariableBitRate: file.isVariableBitRate ?? null,
      })),
    })),
  };
}

async function readCapped(
  response: Response,
  maxBytes: number,
): Promise<string> {
  if (!response.body) {
    const text = await response.text();
    if (Buffer.byteLength(text, 'utf8') > maxBytes) {
      throw new SoulseekUnavailableError('response_too_large');
    }
    return text;
  }
  const reader = response.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      if (!value) continue;
      total += value.byteLength;
      if (total > maxBytes) {
        await reader.cancel().catch(() => undefined);
        throw new SoulseekUnavailableError('response_too_large');
      }
      chunks.push(value);
    }
  } finally {
    reader.releaseLock();
  }
  const combined = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    combined.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return new TextDecoder().decode(combined);
}

export function createSlskdClient(options: SlskdClientOptions): SoulseekClient {
  const baseUrl = options.baseUrl.replace(/\/+$/, '');
  const apiKey = options.apiKey;
  const timeoutMs = options.timeoutMs ?? DEFAULT_TIMEOUT_MS;
  const maxResponseBytes = options.maxResponseBytes ?? MAX_RESPONSE_BYTES;
  const fetchImpl = options.fetchImpl ?? fetch;

  async function request(
    path: string,
    init: { method: string; body?: unknown; expectJson: boolean },
  ): Promise<{ status: number; text: string }> {
    const headers: Record<string, string> = { accept: 'application/json' };
    if (apiKey) headers['x-api-key'] = apiKey;
    if (init.body !== undefined) headers['content-type'] = 'application/json';
    let response: Response;
    try {
      response = await fetchImpl(`${baseUrl}${path}`, {
        method: init.method,
        headers,
        ...(init.body !== undefined ? { body: JSON.stringify(init.body) } : {}),
        // A redirect would forward X-API-Key to whatever host the companion points at.
        redirect: 'error',
        signal: AbortSignal.timeout(timeoutMs),
      });
    } catch (error) {
      const name = error instanceof Error ? error.name : '';
      const code = (error as { cause?: { code?: string }; code?: string }).cause?.code ??
        (error as { code?: string }).code;
      if (name === 'TimeoutError' || name === 'AbortError' || code === 'UND_ERR_CONNECT_TIMEOUT') {
        throw new SoulseekUnavailableError('timeout');
      }
      if (name === 'TypeError' && /redirect/i.test(error instanceof Error ? error.message : '')) {
        throw new SoulseekUnavailableError('redirect');
      }
      throw new SoulseekUnavailableError('network');
    }
    let text = '';
    if (init.expectJson || response.ok) {
      try {
        text = await readCapped(response, maxResponseBytes);
      } catch (error) {
        if (error instanceof SoulseekUnavailableError) throw error;
        throw new SoulseekUnavailableError('network');
      }
    }
    return { status: response.status, text };
  }

  function parseJson<T>(text: string, schema: z.ZodType<T>): T {
    let value: unknown;
    try {
      value = text.length === 0 ? undefined : JSON.parse(text);
    } catch {
      throw new SoulseekUnavailableError('invalid_response');
    }
    const parsed = schema.safeParse(value);
    if (!parsed.success) throw new SoulseekUnavailableError('invalid_response');
    return parsed.data;
  }

  return {
    async startSearch(input) {
      const { status, text } = await request('/api/v0/searches', {
        method: 'POST',
        expectJson: true,
        body: {
          id: input.id,
          searchText: input.query,
          // slskd 0.26.2 passes this straight through to Soulseek.NET, which reads it as
          // milliseconds (an unmultiplied 15 times a live search out in ~17 ms with zero
          // responses, despite the DTO comment saying seconds). Send milliseconds.
          searchTimeout: (input.timeoutSec ?? 15) * 1000,
          responseLimit: 100,
          fileLimit: 10_000,
        },
      });
      if (status === 429) throw new SoulseekUnavailableError('http_status', 'The Soulseek companion is busy.');
      if (status < 200 || status >= 300) throw new SoulseekUnavailableError('http_status');
      return mapSearch(parseJson(text, searchSchema));
    },

    async getSearch(id) {
      const { status, text } = await request(
        `/api/v0/searches/${encodeURIComponent(id)}?includeResponses=true`,
        { method: 'GET', expectJson: true },
      );
      if (status === 404) return null;
      if (status < 200 || status >= 300) throw new SoulseekUnavailableError('http_status');
      return mapSearch(parseJson(text, searchSchema));
    },

    async enqueueDownload(input) {
      const { status, text } = await request('/api/v0/transfers/downloads/batches', {
        method: 'POST',
        expectJson: true,
        body: {
          id: input.batchId,
          searchId: input.searchId,
          username: input.username,
          files: [{ filename: input.filename, size: input.sizeBytes }],
          options: { destination: input.batchId },
        },
      });
      if (status === 404) {
        return {
          enqueued: false,
          failures: [{ filename: input.filename, message: 'peer_offline' }],
        };
      }
      if (status === 400 || status === 403) {
        return {
          enqueued: false,
          failures: [{ filename: input.filename, message: 'rejected' }],
        };
      }
      if (status === 409) {
        return {
          enqueued: false,
          failures: [{ filename: input.filename, message: 'duplicate' }],
        };
      }
      if (status === 429 || status >= 500) throw new SoulseekUnavailableError('http_status');
      if (status !== 200 && status !== 201 && status !== 207) {
        throw new SoulseekUnavailableError('http_status');
      }
      const parsed = parseJson(text, enqueueResponseSchema);
      const failures = parsed.failures.map((failure) => ({
        filename: failure.filename,
        message: failure.message,
      }));
      return { enqueued: failures.length === 0, failures };
    },

    async listDownloads() {
      const { status, text } = await request('/api/v0/transfers/downloads', {
        method: 'GET',
        expectJson: true,
      });
      if (status < 200 || status >= 300) throw new SoulseekUnavailableError('http_status');
      const parsed = parseJson(text, z.array(downloadUserSchema));
      const transfers: SlskdTransfer[] = [];
      for (const user of parsed) {
        for (const directory of user.directories) {
          for (const file of directory.files) {
            transfers.push({
              id: file.id,
              batchId: file.batchId ?? null,
              username: file.username || user.username,
              filename: file.filename,
              size: file.size,
              state: file.state,
              bytesTransferred: file.bytesTransferred,
              percentComplete: file.percentComplete,
              placeInQueue: file.placeInQueue,
              exception: file.exception,
            });
          }
        }
      }
      return transfers;
    },

    async cancelDownload(input) {
      const { status } = await request(
        `/api/v0/transfers/downloads/${encodeURIComponent(input.username)}/${encodeURIComponent(input.transferId)}?remove=true`,
        { method: 'DELETE', expectJson: false },
      );
      if (status === 404 || status === 204 || (status >= 200 && status < 300)) return;
      if (status === 429 || status >= 500) throw new SoulseekUnavailableError('http_status');
      throw new SoulseekUnavailableError('http_status');
    },
  };
}
