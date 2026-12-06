import type { ErrorCode, ServerFailure } from '@/core/errors/apiFailure';

/**
 * A server upload session, reduced to what resuming needs
 * (`components.schemas.UploadSession`).
 */
export type UploadSession = {
  uploadId: string;
  chunkSizeBytes: number;
  chunkCount: number;
  /** Ascending indexes the server stored. The authoritative resume list (ADR-0007). */
  receivedChunks: number[];
  /** The digest is already indexed: skip the transfer (`API.md` §7.2). */
  alreadyExists: boolean;
  existingTrackId: string | null;
};

/** An `ImportJob`, reduced to the four facts the queue stores. */
export type ImportState = {
  importId: string;
  /** `queued`, `running`, `succeeded`, `failed` or `partial`; an unknown value is polled. */
  status: string;
  /** 0–100, as the contract sends it. */
  progress: number;
  trackId: string | null;
  /** `ImportError.code` of a `failed` job, as the wire value. */
  errorCode: ErrorCode | null;
};

export function isTerminalImport(state: ImportState): boolean {
  return state.status === 'succeeded' || state.status === 'failed' || state.status === 'partial';
}

export function isFailedImport(state: ImportState): boolean {
  return state.status === 'failed';
}

/** `PUT /uploads/{id}/chunks/{index}`: raw bytes and the window they occupy. */
export type PutChunkInput = {
  uploadId: string;
  index: number;
  /** `bytes <start>-<end>/<total>`. */
  contentRange: string;
  bytes: Uint8Array<ArrayBuffer>;
};

/**
 * The upload half of the contract, as the engine needs it.
 *
 * A port, not a client: the engine is pure logic over these calls, so the resume and retry rules
 * are tested without a socket (`docs/qa/TESTING.md` §8).
 */
export type UploadGateway = {
  /**
   * `limits.maxUploadBytes` from `GET /server/info`, or null when the server did not answer.
   * Null disables the local pre-check instead of blocking uploads.
   */
  maxUploadBytes(): Promise<number | null>;
  /** `POST /uploads` with the row's persisted open key, so a retry resumes one session. */
  open(input: {
    filename: string;
    sizeBytes: number;
    idempotencyKey: string;
    sha256?: string | null;
    contentType?: string | null;
  }): Promise<UploadSession>;
  /** `GET /uploads/{id}`: the authoritative resume list. */
  inspect(uploadId: string): Promise<UploadSession>;
  /** `PUT /uploads/{id}/chunks/{index}` with raw bytes and `Content-Range`. */
  putChunk(input: PutChunkInput): Promise<void>;
  /** `POST /uploads/{id}/complete`; a 409 replay surfaces as a `ServerFailure`. */
  complete(uploadId: string, input: { idempotencyKey: string; sha256?: string | null }): Promise<ImportState>;
  /** `GET /imports/{id}`. */
  importState(importId: string): Promise<ImportState>;
  /** `DELETE /uploads/{id}`, best effort. */
  cancel(uploadId: string): Promise<void>;
};

/**
 * A gateway that can drop the request in flight.
 *
 * Separate from `UploadGateway` on purpose: it is a capability, not part of the contract the
 * engine needs, so a fake without it keeps compiling and the engine only uses it when present.
 * `ApiUploadGateway` implements it with `AbortController`, which is what makes "stop all" stop
 * *now* instead of after the current chunk.
 */
export type AbortableUploadGateway = {
  /** Aborts every request in flight. Idempotent; the next transfer gets a fresh controller. */
  abortInFlight(): void;
};

export function isAbortableGateway(gateway: UploadGateway): gateway is UploadGateway & AbortableUploadGateway {
  return typeof (gateway as Partial<AbortableUploadGateway>).abortInFlight === 'function';
}

/** A 409 replay of an accepted `complete`: the import id is in `details`. */
export function replayImportId(failure: ServerFailure): string | null {
  if (failure.code !== 'conflict') return null;
  const value = failure.details.importId;
  return typeof value === 'string' ? value : null;
}
