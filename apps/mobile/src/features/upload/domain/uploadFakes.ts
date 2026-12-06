import { serverFailure, type ApiFailure } from '@/core/errors/apiFailure';

import { UploadSourceFailure, type UploadFileSource } from './uploadFileSource';
import type { ImportState, UploadGateway, UploadSession } from './uploadGateway';
import type { UploadKeepAlive } from './uploadKeepAlive';

/**
 * Test doubles for the upload feature, shared by the suites in this folder.
 *
 * They are the Flutter `test/support/fake_upload.dart` ported: a clock a test moves by hand, a
 * file whose bytes the test dictates, a gateway scripted by call name, and a keep-alive that
 * records what it was told.
 */

/** A clock a test moves by hand. Epoch milliseconds, UTC like the rows (`AGENTS` §5). */
export class FakeClock {
  private current: number;

  constructor(start = Date.UTC(2026, 11, 5, 10)) {
    this.current = start;
  }

  now = (): number => this.current;

  advance(milliseconds: number): void {
    this.current += milliseconds;
  }
}

/** A file whose bytes the test dictates, with no disk access. */
export class FakeFileSource implements UploadFileSource {
  readonly bytes: Uint8Array<ArrayBuffer>;
  readonly readable: boolean;
  reads = 0;
  hashes = 0;

  constructor(options: { sizeBytes?: number; readable?: boolean } = {}) {
    const size = options.sizeBytes ?? 20;
    this.bytes = new Uint8Array(size);
    for (let index = 0; index < size; index += 1) this.bytes[index] = index % 251;
    this.readable = options.readable ?? true;
  }

  async length(): Promise<number | null> {
    return this.bytes.length;
  }

  async read(_path: string, offset: number, length: number): Promise<Uint8Array<ArrayBuffer>> {
    this.reads += 1;
    if (!this.readable) throw new UploadSourceFailure('unreadable', 'file_unreadable');
    if (offset + length > this.bytes.length) {
      throw new UploadSourceFailure('short read', 'file_changed');
    }
    return new Uint8Array(this.bytes.subarray(offset, offset + length));
  }

  async sha256(): Promise<string> {
    this.hashes += 1;
    if (!this.readable) throw new UploadSourceFailure('unreadable', 'file_unreadable');
    return 'a'.repeat(64);
  }
}

/** One recorded gateway call. */
export type GatewayCall = { name: string; args: Record<string, unknown> };

export type FakeUploadGatewayOptions = {
  chunkSizeBytes?: number;
  chunkCount?: number;
  maxBytes?: number | null;
  serverChunks?: readonly number[];
  alreadyExists?: boolean;
  existingTrackId?: string | null;
  importStatuses?: readonly string[];
};

/**
 * The contract, scripted by the test.
 *
 * Every call is recorded so a resume test can assert *which indexes* were sent, which is the
 * whole point of the exercise: "resumed" means index 0 was not sent again.
 */
export class FakeUploadGateway implements UploadGateway {
  chunkSizeBytes: number;
  chunkCount: number;
  maxBytes: number | null;
  serverChunks: number[];
  alreadyExists: boolean;
  existingTrackId: string | null;
  importStatuses: string[];

  readonly calls: GatewayCall[] = [];
  readonly sentChunks: number[] = [];
  /** Thrown by a call whose name is in here, before it does anything. */
  readonly failures = new Map<string, unknown>();
  /** Failures that clear themselves once thrown: "the first attempt failed, the retry worked". */
  readonly singleShot = new Set<string>();
  /** Runs after the named call succeeded: how a test kills the process mid-transfer. */
  readonly after = new Map<string, () => void>();

  aborts = 0;
  private releaseAbort: () => void = () => undefined;
  /** Resolves once `abortInFlight()` has been called: the blocked-chunk test awaits it. */
  readonly aborted: Promise<void>;

  /** Called when a chunk PUT starts, so a test can wait for the transfer to be in flight. */
  onChunkStarted: (() => void) | null = null;
  /** When set, `putChunk` waits for this before answering. */
  chunkGate: Promise<void> | null = null;

  uploadId: string | null = null;
  imports = 0;

  constructor(options: FakeUploadGatewayOptions = {}) {
    this.chunkSizeBytes = options.chunkSizeBytes ?? 8;
    this.chunkCount = options.chunkCount ?? 3;
    this.maxBytes = options.maxBytes === undefined ? 1 << 30 : options.maxBytes;
    this.serverChunks = [...(options.serverChunks ?? [])];
    this.alreadyExists = options.alreadyExists ?? false;
    this.existingTrackId = options.existingTrackId ?? null;
    this.importStatuses = [...(options.importStatuses ?? ['queued', 'running', 'succeeded'])];
    this.aborted = new Promise((resolve) => {
      this.releaseAbort = resolve;
    });
  }

  callsNamed(name: string): GatewayCall[] {
    return this.calls.filter((call) => call.name === name);
  }

  abortInFlight(): void {
    this.aborts += 1;
    this.releaseAbort();
  }

  async maxUploadBytes(): Promise<number | null> {
    this.calls.push({ name: 'maxUploadBytes', args: {} });
    return this.maxBytes;
  }

  async open(input: {
    filename: string;
    sizeBytes: number;
    idempotencyKey: string;
    sha256?: string | null;
    contentType?: string | null;
  }): Promise<UploadSession> {
    this.calls.push({
      name: 'open',
      args: {
        filename: input.filename,
        sizeBytes: input.sizeBytes,
        idempotencyKey: input.idempotencyKey,
        sha256: input.sha256 ?? null,
        contentType: input.contentType ?? null,
      },
    });
    await this.maybeFail('open');
    this.uploadId = this.alreadyExists ? 'dup-session' : 'session-1';
    const session: UploadSession = {
      uploadId: this.uploadId,
      chunkSizeBytes: this.chunkSizeBytes,
      chunkCount: this.chunkCount,
      receivedChunks: this.alreadyExists ? [] : [...this.serverChunks],
      alreadyExists: this.alreadyExists,
      existingTrackId: this.existingTrackId,
    };
    this.runAfter('open');
    return session;
  }

  async inspect(uploadId: string): Promise<UploadSession> {
    this.calls.push({ name: 'inspect', args: { uploadId } });
    await this.maybeFail('inspect');
    const session: UploadSession = {
      uploadId,
      chunkSizeBytes: this.chunkSizeBytes,
      chunkCount: this.chunkCount,
      receivedChunks: [...this.serverChunks],
      alreadyExists: this.alreadyExists,
      existingTrackId: this.existingTrackId,
    };
    this.runAfter('inspect');
    return session;
  }

  async putChunk(input: {
    uploadId: string;
    index: number;
    contentRange: string;
    bytes: Uint8Array<ArrayBuffer>;
  }): Promise<void> {
    this.calls.push({
      name: 'putChunk',
      args: { index: input.index, contentRange: input.contentRange, length: input.bytes.length },
    });
    this.onChunkStarted?.();
    if (this.chunkGate) await this.chunkGate;
    await this.maybeFail('putChunk');
    await this.maybeFail(`putChunk:${input.index}`);
    this.sentChunks.push(input.index);
    if (!this.serverChunks.includes(input.index)) this.serverChunks.push(input.index);
    this.runAfter('putChunk');
    this.runAfter(`putChunk:${input.index}`);
  }

  async complete(
    uploadId: string,
    input: { idempotencyKey: string; sha256?: string | null },
  ): Promise<ImportState> {
    this.calls.push({
      name: 'complete',
      args: { uploadId, idempotencyKey: input.idempotencyKey, sha256: input.sha256 ?? null },
    });
    await this.maybeFail('complete');
    this.imports += 1;
    this.runAfter('complete');
    return {
      importId: `import-${this.imports}`,
      status: this.importStatuses[0] ?? 'queued',
      progress: 0,
      trackId: null,
      errorCode: null,
    };
  }

  async importState(importId: string): Promise<ImportState> {
    this.calls.push({ name: 'importState', args: { importId } });
    await this.maybeFail('importState');
    const poll = this.callsNamed('importState').length - 1;
    const index = Math.min(Math.max(poll, 0), Math.max(this.importStatuses.length - 1, 0));
    const status = this.importStatuses[index] ?? 'running';
    this.runAfter('importState');
    return {
      importId,
      status,
      progress: 100,
      trackId: status === 'succeeded' || status === 'partial' ? 'track-1' : null,
      errorCode: status === 'failed' ? 'unsupported_codec' : null,
    };
  }

  async cancel(uploadId: string): Promise<void> {
    this.calls.push({ name: 'cancel', args: { uploadId } });
  }

  private async maybeFail(name: string): Promise<void> {
    if (!this.failures.has(name)) return;
    const failure = this.failures.get(name);
    if (this.singleShot.has(name)) this.failures.delete(name);
    throw failure;
  }

  private runAfter(name: string): void {
    this.after.get(name)?.();
  }
}

/** Records what the keep-alive was told, so a test can assert the notification text. */
export class RecordingKeepAlive implements UploadKeepAlive {
  readonly begun: string[] = [];
  readonly updates: string[] = [];
  ended = 0;

  async begin(label: string): Promise<void> {
    this.begun.push(label);
  }

  async update(label: string): Promise<void> {
    this.updates.push(label);
  }

  async end(): Promise<void> {
    this.ended += 1;
  }
}

/** An envelope-shaped failure for a scripted gateway. */
export function failureWithCode(
  code: Parameters<typeof serverFailure>[1],
  options: { status?: number; details?: Record<string, unknown> } = {},
): ApiFailure {
  return serverFailure(options.status ?? 500, code, { details: options.details ?? {} });
}
