import { describe, expect, it, vi } from 'vitest';
import { createSlskdClient, SoulseekUnavailableError } from './client.js';

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json' },
  });
}

describe('slskd client', () => {
  it('starts a search with the search id, timeout in milliseconds and API key header', async () => {
    const fetchImpl = vi.fn(async () =>
      jsonResponse({
        id: '0194d3f2-8f1a-7c3e-9b6d-2a4f5c8e1a71',
        searchText: 'xtal',
        state: 'InProgress',
        isComplete: false,
        responses: [],
      }),
    );
    const client = createSlskdClient({
      baseUrl: 'http://slskd:5030/',
      apiKey: 'k'.repeat(24),
      fetchImpl: fetchImpl as unknown as typeof fetch,
    });
    const search = await client.startSearch({
      id: '0194d3f2-8f1a-7c3e-9b6d-2a4f5c8e1a71',
      query: 'xtal',
    });
    expect(search.isComplete).toBe(false);
    expect(search.query).toBe('xtal');
    const [url, init] = fetchImpl.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe('http://slskd:5030/api/v0/searches');
    expect(init.method).toBe('POST');
    expect((init.headers as Record<string, string>)['x-api-key']).toBe('k'.repeat(24));
    expect(JSON.parse(String(init.body))).toMatchObject({
      id: '0194d3f2-8f1a-7c3e-9b6d-2a4f5c8e1a71',
      searchText: 'xtal',
      searchTimeout: 15_000,
      responseLimit: 100,
      fileLimit: 10000,
    });
  });

  it('polls a search with responses and returns null on 404', async () => {
    const fetchImpl = vi
      .fn()
      .mockResolvedValueOnce(
        jsonResponse({
          id: '0194d3f2-8f1a-7c3e-9b6d-2a4f5c8e1a71',
          searchText: 'xtal',
          isComplete: true,
          responses: [
            {
              username: 'peer',
              hasFreeUploadSlot: true,
              queueLength: 2,
              uploadSpeed: 1000,
              files: [{ filename: 'a.flac', size: 10, extension: 'flac', length: 12 }],
            },
          ],
        }),
      )
      .mockResolvedValueOnce(new Response(null, { status: 404 }));
    const client = createSlskdClient({
      baseUrl: 'http://slskd:5030',
      fetchImpl: fetchImpl as unknown as typeof fetch,
    });
    const found = await client.getSearch('0194d3f2-8f1a-7c3e-9b6d-2a4f5c8e1a71');
    expect(found?.isComplete).toBe(true);
    expect(found?.responses[0]?.files[0]?.filename).toBe('a.flac');
    expect(await client.getSearch('0194d3f2-8f1a-7c3e-9b6d-2a4f5c8e1a71')).toBeNull();
  });

  it('enqueues one download as a batch and reports failures', async () => {
    const fetchImpl = vi
      .fn()
      .mockResolvedValueOnce(jsonResponse({ batch: { id: 'b' }, failures: [] }, 201))
      .mockResolvedValueOnce(new Response(null, { status: 404 }))
      .mockResolvedValueOnce(jsonResponse({ batch: { id: 'b' }, failures: [{ filename: 'a.flac', message: 'Already in progress' }] }, 207));
    const client = createSlskdClient({
      baseUrl: 'http://slskd:5030',
      fetchImpl: fetchImpl as unknown as typeof fetch,
    });
    const input = {
      batchId: '0194d3f2-8f1a-7c3e-9b6d-2a4f5c8e1a72',
      searchId: '0194d3f2-8f1a-7c3e-9b6d-2a4f5c8e1a71',
      username: 'peer',
      filename: 'Music\\a.flac',
      sizeBytes: 10,
    };
    expect(await client.enqueueDownload(input)).toEqual({ enqueued: true, failures: [] });
    const [, init] = fetchImpl.mock.calls[0] as unknown as [string, RequestInit];
    expect(JSON.parse(String(init.body))).toMatchObject({
      id: input.batchId,
      searchId: input.searchId,
      username: 'peer',
      files: [{ filename: input.filename, size: 10 }],
      options: { destination: input.batchId },
    });
    expect(await client.enqueueDownload(input)).toEqual({
      enqueued: false,
      failures: [{ filename: 'Music\\a.flac', message: 'peer_offline' }],
    });
    expect(await client.enqueueDownload(input)).toMatchObject({ enqueued: false });
  });

  it('lists and flattens transfers and cancels one', async () => {
    const transfer = {
      id: '0194d3f2-8f1a-7c3e-9b6d-2a4f5c8e1a90',
      batchId: '0194d3f2-8f1a-7c3e-9b6d-2a4f5c8e1a72',
      username: 'peer',
      filename: 'a.flac',
      size: 10,
      state: 'Completed, Succeeded',
      bytesTransferred: 10,
      percentComplete: 100,
    };
    const fetchImpl = vi
      .fn()
      .mockResolvedValueOnce(
        jsonResponse([
          {
            username: 'peer',
            directories: [{ directory: 'Music', fileCount: 1, files: [transfer] }],
          },
        ]),
      )
      .mockResolvedValueOnce(new Response(null, { status: 204 }));
    const client = createSlskdClient({
      baseUrl: 'http://slskd:5030',
      fetchImpl: fetchImpl as unknown as typeof fetch,
    });
    const downloads = await client.listDownloads();
    expect(downloads).toHaveLength(1);
    expect(downloads[0]).toMatchObject({ id: transfer.id, batchId: transfer.batchId, state: 'Completed, Succeeded' });
    await client.cancelDownload({ username: 'peer', transferId: transfer.id });
    const [url, init] = fetchImpl.mock.calls[1] as unknown as [string, RequestInit];
    expect(url).toBe(
      `http://slskd:5030/api/v0/transfers/downloads/peer/${transfer.id}?remove=true`,
    );
    expect(init.method).toBe('DELETE');
  });

  it('maps network failures, timeouts and bad responses to safe unavailable errors', async () => {
    const client = createSlskdClient({
      baseUrl: 'http://slskd:5030',
      apiKey: 'super-secret-api-key',
      fetchImpl: vi.fn(async () => {
        throw new TypeError('fetch failed');
      }) as unknown as typeof fetch,
    });
    let error: unknown;
    try {
      await client.getSearch('0194d3f2-8f1a-7c3e-9b6d-2a4f5c8e1a71');
    } catch (caught) {
      error = caught;
    }
    expect(error).toBeInstanceOf(SoulseekUnavailableError);
    expect((error as Error).message).not.toContain('super-secret-api-key');

    const bad = createSlskdClient({
      baseUrl: 'http://slskd:5030',
      fetchImpl: vi.fn(async () => new Response('not json', { status: 200 })) as unknown as typeof fetch,
    });
    await expect(bad.getSearch('0194d3f2-8f1a-7c3e-9b6d-2a4f5c8e1a71')).rejects.toBeInstanceOf(
      SoulseekUnavailableError,
    );

    const huge = createSlskdClient({
      baseUrl: 'http://slskd:5030',
      maxResponseBytes: 8,
      fetchImpl: vi.fn(async () => new Response('{"longer":"than eight"}', { status: 200 })) as unknown as typeof fetch,
    });
    await expect(huge.getSearch('0194d3f2-8f1a-7c3e-9b6d-2a4f5c8e1a71')).rejects.toMatchObject({
      reason: 'response_too_large',
    });
  });
});
