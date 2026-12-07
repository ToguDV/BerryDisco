import { ApiClient } from '@/api/client';
import { failureMessage, type ServerFailure } from '@/core/errors/apiFailure';
import { TokenGate } from '@/core/http/tokenGate';
import { ApiUploadGateway } from '@/features/upload/data/apiUploadGateway';
import { replayImportId } from '@/features/upload/domain/uploadGateway';

/**
 * The gateway is the only file that knows the upload half of the wire format. It is tested
 * against a fake `fetch`, which is also how the chunk body is asserted: a chunk `PUT` cannot go
 * through `ApiClient.request` (it serialises JSON), so the raw request is the one thing here
 * that a type cannot check.
 */

type Recorded = { url: string; init: RequestInit };

function jsonResponse(status: number, body: unknown, headers: Record<string, string> = {}) {
  const text = JSON.stringify(body);
  return {
    ok: status >= 200 && status < 300,
    status,
    text: async () => text,
    arrayBuffer: async () => new ArrayBuffer(0),
    headers: {
      get: (name: string) => headers[name.toLowerCase()] ?? null,
    },
  } as unknown as Response;
}

function emptyResponse(status = 204) {
  return {
    ok: status >= 200 && status < 300,
    status,
    text: async () => '',
    arrayBuffer: async () => new ArrayBuffer(0),
    headers: { get: () => null },
  } as unknown as Response;
}

const sessionWire = {
  uploadId: '0194d3f2-8f1a-7c3e-9b6d-2a4f5c8e1a81',
  status: 'open',
  chunkSizeBytes: 8_388_608,
  chunkCount: 4,
  receivedBytes: 25_165_824,
  receivedChunks: [0, 1, 2],
  alreadyExists: false,
  existingTrackId: null,
  sha256: 'a'.repeat(64),
  createdAt: '2026-12-05T10:21:00Z',
  expiresAt: '2026-12-07T10:21:00Z',
} as const;

const importWire = {
  importId: '0194d3f2-8f1a-7c3e-9b6d-2a4f5c8e1a91',
  uploadId: sessionWire.uploadId,
  status: 'running',
  progress: 40,
  trackId: null,
  warnings: [],
  error: null,
  createdAt: '2026-12-05T10:24:00Z',
  startedAt: null,
  finishedAt: null,
} as const;

function gatewayWith(
  responses: (recorded: Recorded) => Response | Promise<Response>,
  options: { rotate?: () => Promise<string | null>; chunkTimeoutMs?: number } = {},
) {
  const recorded: Recorded[] = [];
  const fetchImpl = (async (input: string | URL | Request, init?: RequestInit) => {
    const entry: Recorded = { url: String(input), init: init ?? {} };
    recorded.push(entry);
    return responses(entry);
  }) as typeof fetch;

  const tokens = new TokenGate();
  tokens.setAccessToken('access-token');
  const api = new ApiClient({ origin: () => 'https://berry.test', tokens, fetchImpl });
  const gateway = new ApiUploadGateway({
    api,
    accessToken: () => tokens.accessToken,
    ...(options.rotate ? { rotate: options.rotate } : {}),
    ...(options.chunkTimeoutMs === undefined ? {} : { chunkTimeoutMs: options.chunkTimeoutMs }),
    fetchImpl,
  });
  return { gateway, recorded };
}

const jsonBody = (recorded: Recorded): Record<string, unknown> =>
  JSON.parse(String(recorded.init.body)) as Record<string, unknown>;

const headersOf = (recorded: Recorded): Record<string, string> =>
  recorded.init.headers as Record<string, string>;

describe('ApiUploadGateway', () => {
  it('opens a session with the row idempotency key and maps the reply', async () => {
    const { gateway, recorded } = gatewayWith(() => jsonResponse(201, sessionWire));

    const session = await gateway.open({
      filename: '01 Xtal.flac',
      sizeBytes: 30_015_488,
      idempotencyKey: 'open-key',
      sha256: 'a'.repeat(64),
      contentType: 'audio/flac',
    });

    expect(recorded[0]!.url).toBe('https://berry.test/api/v1/uploads');
    expect(recorded[0]!.init.method).toBe('POST');
    expect(headersOf(recorded[0]!).Authorization).toBe('Bearer access-token');
    expect(headersOf(recorded[0]!)['Idempotency-Key']).toBe('open-key');
    expect(jsonBody(recorded[0]!)).toEqual({
      filename: '01 Xtal.flac',
      sizeBytes: 30_015_488,
      sha256: 'a'.repeat(64),
      contentType: 'audio/flac',
    });
    expect(session).toEqual({
      uploadId: sessionWire.uploadId,
      chunkSizeBytes: 8_388_608,
      chunkCount: 4,
      receivedChunks: [0, 1, 2],
      alreadyExists: false,
      existingTrackId: null,
    });
  });

  it('turns a cancelled or expired session into not_found, so the engine re-creates it', async () => {
    const { gateway } = gatewayWith(() => jsonResponse(200, { ...sessionWire, status: 'expired' }));

    await expect(
      gateway.inspect(sessionWire.uploadId),
    ).rejects.toMatchObject({ kind: 'server', status: 404, code: 'not_found' });
  });

  it('inspects a session at the documented path', async () => {
    const { gateway, recorded } = gatewayWith(() => jsonResponse(200, sessionWire));

    const session = await gateway.inspect(sessionWire.uploadId);

    expect(recorded[0]!.url).toBe(`https://berry.test/api/v1/uploads/${sessionWire.uploadId}`);
    expect(recorded[0]!.init.method ?? 'GET').toBe('GET');
    expect(session.receivedChunks).toEqual([0, 1, 2]);
  });

  it('puts a chunk as raw bytes with the window and the bearer', async () => {
    const { gateway, recorded } = gatewayWith(() => emptyResponse(204));
    const bytes = new Uint8Array([1, 2, 3, 4, 5, 6, 7, 8]);

    await gateway.putChunk({
      uploadId: sessionWire.uploadId,
      index: 2,
      contentRange: 'bytes 16-23/24',
      bytes,
    });

    const sent = recorded[0]!;
    expect(sent.url).toBe(
      `https://berry.test/api/v1/uploads/${sessionWire.uploadId}/chunks/2`,
    );
    expect(sent.init.method).toBe('PUT');
    const headers = headersOf(sent);
    expect(headers.Authorization).toBe('Bearer access-token');
    expect(headers['Content-Range']).toBe('bytes 16-23/24');
    expect(headers['Content-Type']).toBe('application/octet-stream');
    expect(sent.init.body).toBe(bytes);
  });

  it('surfaces a 429 as rate_limited even without a readable body', async () => {
    const { gateway } = gatewayWith(() => emptyResponse(429));

    await expect(
      gateway.putChunk({
        uploadId: 'u1',
        index: 0,
        contentRange: 'bytes 0-7/20',
        bytes: new Uint8Array(8),
      }),
    ).rejects.toMatchObject({ kind: 'server', status: 429, code: 'rate_limited' });
  });

  it('keeps the reason of a rejected chunk so the row can explain it', async () => {
    const { gateway } = gatewayWith(() =>
      jsonResponse(409, {
        error: {
          code: 'conflict',
          message: 'Chunk 2 is already stored with different content.',
          details: { reason: 'chunk_already_stored', index: 2 },
          requestId: 'req-1',
        },
      }),
    );

    const failure = (await gateway
      .putChunk({
        uploadId: 'u1',
        index: 2,
        contentRange: 'bytes 16-23/24',
        bytes: new Uint8Array(8),
      })
      .catch((error: unknown) => error)) as ServerFailure;

    expect(failure.code).toBe('conflict');
    expect(failure.details.reason).toBe('chunk_already_stored');
    expect(failureMessage(failure)).toBe('That upload was corrupted. Upload it again.');
  });

  it('completes with the open key and maps the import job', async () => {
    const { gateway, recorded } = gatewayWith(() => jsonResponse(202, importWire, { 'retry-after': '1' }));

    const state = await gateway.complete(sessionWire.uploadId, {
      idempotencyKey: 'open-key',
      sha256: 'a'.repeat(64),
    });

    expect(recorded[0]!.url).toBe(
      `https://berry.test/api/v1/uploads/${sessionWire.uploadId}/complete`,
    );
    expect(headersOf(recorded[0]!)['Idempotency-Key']).toBe('open-key');
    expect(jsonBody(recorded[0]!)).toEqual({ sha256: 'a'.repeat(64) });
    expect(state).toEqual({
      importId: importWire.importId,
      status: 'running',
      progress: 40,
      trackId: null,
      errorCode: null,
    });
  });

  it('exposes the import id of a completed-session replay', async () => {
    const { gateway } = gatewayWith(() =>
      jsonResponse(409, {
        error: {
          code: 'conflict',
          message: 'This upload has already been completed.',
          details: { reason: 'upload_already_completed', importId: 'import-9' },
        },
      }),
    );

    const failure = (await gateway
      .complete(sessionWire.uploadId, { idempotencyKey: 'open-key' })
      .catch((error: unknown) => error)) as ServerFailure;

    expect(failure.code).toBe('conflict');
    expect(replayImportId(failure)).toBe('import-9');
  });

  it('maps an import failure code and a poll path', async () => {
    const { gateway, recorded } = gatewayWith(() =>
      jsonResponse(200, {
        ...importWire,
        status: 'failed',
        progress: 100,
        error: { code: 'unsupported_codec', message: 'WMA is not importable.' },
      }),
    );

    const state = await gateway.importState('import-9');

    expect(recorded[0]!.url).toBe('https://berry.test/api/v1/imports/import-9');
    expect(state.status).toBe('failed');
    expect(state.errorCode).toBe('unsupported_codec');
  });

  it('cancels with DELETE', async () => {
    const { gateway, recorded } = gatewayWith(() => emptyResponse(204));

    await gateway.cancel(sessionWire.uploadId);

    expect(recorded[0]!.init.method).toBe('DELETE');
    expect(recorded[0]!.url).toBe(`https://berry.test/api/v1/uploads/${sessionWire.uploadId}`);
  });

  it('reads the upload ceiling from server/info and disables the check when it fails', async () => {
    const ok = gatewayWith(() =>
      jsonResponse(200, {
        name: 'berrydisco',
        version: '1.0.0',
        limits: { maxUploadBytes: 2_147_483_648, allowedCodecs: ['flac'], maxTrackDurationSec: 14_400 },
        capabilities: [],
        features: {},
      }),
    );
    await expect(ok.gateway.maxUploadBytes()).resolves.toBe(2_147_483_648);

    const broken = gatewayWith(() => jsonResponse(500, { error: { code: 'internal_error' } }));
    await expect(broken.gateway.maxUploadBytes()).resolves.toBeNull();
  });

  it('aborts the chunk in flight', async () => {
    let rejectWithAbort: (error: Error) => void = () => undefined;
    const { gateway } = gatewayWith(
      (recorded) =>
        new Promise<Response>((_resolve, reject) => {
          rejectWithAbort = reject;
          recorded.init.signal?.addEventListener('abort', () => reject(new Error('aborted')));
        }),
    );

    const inFlight = gateway
      .putChunk({
        uploadId: 'u1',
        index: 0,
        contentRange: 'bytes 0-7/20',
        bytes: new Uint8Array(8),
      })
      .catch((error: unknown) => error);

    // The listener is attached by the fake fetch inside the call; aborting after it starts is
    // the same order `cancelAll` uses.
    await Promise.resolve();
    gateway.abortInFlight();
    rejectWithAbort(new Error('aborted'));

    const failure = (await inFlight) as { kind?: string; aborted?: boolean };
    expect(failure.kind).toBe('network');
    expect(failure.aborted).toBe(true);
  });

  it('rotates once on token_expired and replays the same chunk with the new bearer', async () => {
    // `API.md` §5: a 401 whose code is `token_expired` means "Refresh, retry once". The access
    // token lives 900 s and a large file outlives it, so a chunk `PUT` that ignores this fails
    // every file that is still transferring when the token turns over.
    let rotateCalls = 0;
    let puts = 0;
    const { gateway, recorded } = gatewayWith(
      () =>
        (puts += 1) === 1
          ? jsonResponse(401, {
              error: { code: 'token_expired', message: 'Access token expired.' },
            })
          : emptyResponse(204),
      {
        rotate: async () => {
          rotateCalls += 1;
          return 'fresh-token';
        },
      },
    );
    const bytes = new Uint8Array([1, 2, 3, 4, 5, 6, 7, 8]);

    await gateway.putChunk({
      uploadId: sessionWire.uploadId,
      index: 2,
      contentRange: 'bytes 16-23/24',
      bytes,
    });

    expect(rotateCalls).toBe(1);
    expect(recorded).toHaveLength(2);
    expect(headersOf(recorded[0]!).Authorization).toBe('Bearer access-token');
    // The replay is the same PUT, not a new one: same window, same bytes, new bearer.
    expect(headersOf(recorded[1]!).Authorization).toBe('Bearer fresh-token');
    expect(recorded[1]!.url).toBe(recorded[0]!.url);
    expect(recorded[1]!.init.method).toBe('PUT');
    expect(headersOf(recorded[1]!)['Content-Range']).toBe('bytes 16-23/24');
    expect(recorded[1]!.init.body).toBe(bytes);
  });

  it('fails on a second 401 instead of rotating again', async () => {
    let rotateCalls = 0;
    const { gateway, recorded } = gatewayWith(
      () => jsonResponse(401, { error: { code: 'token_expired', message: 'Access token expired.' } }),
      {
        rotate: async () => {
          rotateCalls += 1;
          return `fresh-token-${rotateCalls}`;
        },
      },
    );

    await expect(
      gateway.putChunk({
        uploadId: 'u1',
        index: 0,
        contentRange: 'bytes 0-7/20',
        bytes: new Uint8Array(8),
      }),
    ).rejects.toMatchObject({ kind: 'server', status: 401, code: 'token_expired' });

    expect(rotateCalls).toBe(1);
    expect(recorded).toHaveLength(2);
  });

  it('does not rotate on a 401 that is not token_expired', async () => {
    let rotateCalls = 0;
    const { gateway, recorded } = gatewayWith(
      () => jsonResponse(401, { error: { code: 'unauthorized', message: 'Session ended.' } }),
      {
        rotate: async () => {
          rotateCalls += 1;
          return 'fresh-token';
        },
      },
    );

    await expect(
      gateway.putChunk({
        uploadId: 'u1',
        index: 0,
        contentRange: 'bytes 0-7/20',
        bytes: new Uint8Array(8),
      }),
    ).rejects.toMatchObject({ kind: 'server', status: 401, code: 'unauthorized' });

    expect(rotateCalls).toBe(0);
    expect(recorded).toHaveLength(1);
  });

  it('gives up on a stalled chunk as a network failure after the 60 s chunk budget', async () => {
    // `client.ts` §4: "One timeout. A request that stops answering is a NetworkFailure, not a
    // hang." A dead socket must surface as `{ kind: 'network' }`, which the engine retries, and
    // not as an upload that sits there with no error.
    jest.useFakeTimers();
    try {
      const { gateway, recorded } = gatewayWith(() => new Promise<Response>(() => undefined));
      let outcome: { kind?: string; aborted?: boolean } | undefined;
      const pending = gateway
        .putChunk({
          uploadId: 'u1',
          index: 0,
          contentRange: 'bytes 0-7/20',
          bytes: new Uint8Array(8),
        })
        .then(
          () => {
            outcome = { kind: 'resolved' };
          },
          (error: { kind?: string; aborted?: boolean }) => {
            outcome = error;
          },
        );

      // One second short of the documented budget, nothing has happened yet.
      await jest.advanceTimersByTimeAsync(59_999);
      expect(outcome).toBeUndefined();

      await jest.advanceTimersByTimeAsync(1);
      await pending;

      expect(outcome).toEqual({ kind: 'network' });
      // A cancel is the same failure with `aborted`; a timeout must not look like one.
      expect((outcome as { aborted?: boolean } | undefined)?.aborted).toBeUndefined();
      // The abort is still sent, so the uplink is not left writing a chunk nobody wants.
      expect((recorded[0]!.init.signal as AbortSignal).aborted).toBe(true);
    } finally {
      jest.useRealTimers();
    }
  });
});
