import { parseError, type ApiClient } from '@/api/client';
import type { components } from '@/api/schema.g';
import { apiConfig } from '@/core/config/apiConfig';
import { serverFailure, type ErrorCode } from '@/core/errors/apiFailure';

import {
  type AbortableUploadGateway,
  type ImportState,
  type PutChunkInput,
  type UploadGateway,
  type UploadSession,
} from '../domain/uploadGateway';

type WireSession = components['schemas']['UploadSession'];
type WireImportJob = components['schemas']['ImportJob'];
type WireServerInfo = components['schemas']['ServerInfo'];

export type ApiUploadGatewayDeps = {
  api: ApiClient;
  /** The bearer the chunk stream needs: `api.request` adds it, a raw `fetch` cannot. */
  accessToken: () => string | null;
  /**
   * Asks the auth layer for a fresh access token; single-flight upstream (`TokenGate.rotate`), so
   * the chunks of a large file that expire together join one rotation. Optional: without it a
   * `token_expired` is a plain failure, which is what a test that does not script 401s wants.
   */
  rotate?: () => Promise<string | null>;
  /** Injected by tests; production uses the platform `fetch`. */
  fetchImpl?: typeof fetch;
  /** One chunk's budget; defaults to `apiConfig.upload.chunkTimeoutMs`. */
  chunkTimeoutMs?: number;
};

/**
 * One chunk `PUT`: the answer, its body already read, and the envelope parsed from it.
 * Reading the body once is why the replay below does not need a second `response.text()`.
 */
type ChunkReply = {
  response: Response;
  parsed: ReturnType<typeof parseError>;
};

/**
 * `UploadGateway` over the shared API client.
 *
 * JSON calls go through `ApiClient.request`, so the bearer header, the single-flight refresh on
 * `token_expired`, the timeout and the error envelope are the ones every other screen gets. The
 * chunk `PUT` cannot: `ApiClient` serialises its body as JSON, and a chunk is 8 MiB of raw
 * bytes. It is one `fetch` here, with the same bearer, the same single rotation on
 * `token_expired` (`API.md` §5: "Refresh, retry once"), the same one-timeout rule and the same
 * failure mapping, and the controller set is what `abortInFlight` cancels — the reason "stop
 * all" stops *now* instead of after the current chunk.
 *
 * The generated wire types stop in this file: nothing above `data/` imports `@/api/schema.g`,
 * so a contract change is a compile error here and a runtime surprise nowhere.
 */
export class ApiUploadGateway implements UploadGateway, AbortableUploadGateway {
  private readonly fetchImpl: typeof fetch;
  private readonly chunkTimeoutMs: number;
  private inFlight = new Set<AbortController>();

  constructor(private readonly deps: ApiUploadGatewayDeps) {
    this.fetchImpl = deps.fetchImpl ?? ((input, init) => fetch(input, init));
    this.chunkTimeoutMs = deps.chunkTimeoutMs ?? apiConfig.upload.chunkTimeoutMs;
  }

  async maxUploadBytes(): Promise<number | null> {
    try {
      const info = await this.deps.api.request<WireServerInfo>('/server/info');
      return info.limits.maxUploadBytes;
    } catch {
      // A server that will not answer its own discovery endpoint does not block the upload; the
      // server-side 413 still lands on the row.
      return null;
    }
  }

  async open(input: {
    filename: string;
    sizeBytes: number;
    idempotencyKey: string;
    sha256?: string | null;
    contentType?: string | null;
  }): Promise<UploadSession> {
    const session = await this.deps.api.request<WireSession>('/uploads', {
      method: 'POST',
      headers: { 'Idempotency-Key': input.idempotencyKey },
      body: {
        filename: input.filename,
        sizeBytes: input.sizeBytes,
        ...(input.sha256 ? { sha256: input.sha256 } : {}),
        ...(input.contentType ? { contentType: input.contentType } : {}),
      },
    });
    return sessionOf(session);
  }

  async inspect(uploadId: string): Promise<UploadSession> {
    return sessionOf(await this.deps.api.request<WireSession>(`/uploads/${encodeURIComponent(uploadId)}`));
  }

  async putChunk(input: PutChunkInput): Promise<void> {
    let reply = await this.sendChunk(input, this.deps.accessToken());

    // `API.md` §5, `token_expired`: "Refresh, retry once." The access token lives 900 s and a
    // large file on a phone uplink outlives it, so without this every remaining chunk of that
    // file is a 401 and the row is marked failed. One rotation, one replay, never a loop: a
    // second 401 is the answer, and the engine's retry rule decides what to do with it.
    const rotate = this.deps.rotate;
    if (reply.response.status === 401 && reply.parsed?.code === 'token_expired' && rotate) {
      const rotated = await rotate();
      if (rotated !== null) reply = await this.sendChunk(input, rotated);
    }

    if (reply.response.ok) return;
    const { response, parsed } = reply;
    // A 429 without a readable body is still a rate limit, and treating it as a generic 500
    // would fail a whole folder import over one busy second.
    const code: ErrorCode | null =
      parsed?.code ?? (response.status === 429 ? 'rate_limited' : null);
    const requestId = parsed?.requestId ?? response.headers.get('x-request-id') ?? undefined;
    throw serverFailure(response.status, code, {
      details: parsed?.details ?? {},
      ...(requestId ? { requestId } : {}),
    });
  }

  /**
   * One chunk `PUT` with its own budget.
   *
   * A chunk bypasses `ApiClient`, so the two rules it would have given us live here: no request
   * hangs forever (`client.ts` §4 "One timeout"), and a cancel is not a timeout. A budget that
   * runs out settles the race itself, because a dead socket is not required to reject when its
   * controller aborts; the abort is still sent, so a real `fetch` stops using the uplink.
   */
  private async sendChunk(input: PutChunkInput, token: string | null): Promise<ChunkReply> {
    const controller = new AbortController();
    this.inFlight.add(controller);

    let timedOut = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const budget = new Promise<never>((_resolve, reject) => {
      timer = setTimeout(() => {
        timedOut = true;
        controller.abort();
        reject({ kind: 'network' } as const);
      }, this.chunkTimeoutMs);
    });

    let response: Response;
    try {
      response = await Promise.race([
        this.fetchImpl(
          this.deps.api.url(`/uploads/${encodeURIComponent(input.uploadId)}/chunks/${input.index}`),
          {
            method: 'PUT',
            headers: {
              ...(token ? { Authorization: `Bearer ${token}` } : {}),
              Accept: '*/*',
              'Content-Type': 'application/octet-stream',
              'Content-Range': input.contentRange,
            },
            body: input.bytes,
            signal: controller.signal,
          },
        ),
        budget,
      ]);
    } catch {
      // A timeout is a network failure the engine retries; a `cancelAll` abort is the same
      // shape with `aborted`, which the engine drops instead of retrying a row the user stopped.
      if (timedOut) throw { kind: 'network' } as const;
      if (controller.signal.aborted) {
        // Cancellation is not a server answer and the row is already gone; a network failure
        // keeps the engine's retry rule from treating it as a deterministic 4xx.
        throw { kind: 'network', aborted: true } as const;
      }
      throw { kind: 'network' } as const;
    } finally {
      if (timer !== undefined) clearTimeout(timer);
      this.inFlight.delete(controller);
    }

    const text = await response.text().catch(() => '');
    return { response, parsed: parseError(text) };
  }

  async complete(
    uploadId: string,
    input: { idempotencyKey: string; sha256?: string | null },
  ): Promise<ImportState> {
    const job = await this.deps.api.request<WireImportJob>(
      `/uploads/${encodeURIComponent(uploadId)}/complete`,
      {
        method: 'POST',
        headers: { 'Idempotency-Key': input.idempotencyKey },
        body: input.sha256 ? { sha256: input.sha256 } : {},
      },
    );
    return importStateOf(job);
  }

  async importState(importId: string): Promise<ImportState> {
    return importStateOf(
      await this.deps.api.request<WireImportJob>(`/imports/${encodeURIComponent(importId)}`),
    );
  }

  async cancel(uploadId: string): Promise<void> {
    await this.deps.api.request<void>(`/uploads/${encodeURIComponent(uploadId)}`, { method: 'DELETE' });
  }

  abortInFlight(): void {
    for (const controller of this.inFlight) controller.abort();
    this.inFlight.clear();
  }
}

/**
 * A session the server no longer accepts chunks on is not resumable: the engine's `not_found`
 * path re-creates it once (`API.md` §7.1, `DESIGN.md` §5.8).
 */
function sessionOf(session: WireSession): UploadSession {
  if (session.status === 'cancelled' || session.status === 'expired') {
    throw serverFailure(404, 'not_found');
  }
  return {
    uploadId: session.uploadId,
    chunkSizeBytes: session.chunkSizeBytes,
    chunkCount: session.chunkCount,
    receivedChunks: [...session.receivedChunks],
    alreadyExists: session.alreadyExists,
    existingTrackId: session.existingTrackId,
  };
}

function importStateOf(job: WireImportJob): ImportState {
  return {
    importId: job.importId,
    // An unknown status from a newer server is treated as still running, which is what keeps a
    // client from failing an import it does not understand (AC-03).
    status: job.status,
    progress: job.progress,
    trackId: job.trackId,
    errorCode: job.error?.code ?? null,
  };
}
