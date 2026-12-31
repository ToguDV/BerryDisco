import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { uuidv7 } from '@berrydisco/db';
import type { SoulseekClient, SlskdSearchState, SlskdTransfer } from '@berrydisco/soulseek';
import { SoulseekUnavailableError } from '@berrydisco/soulseek';
import { call, createHarness, login, type Harness } from '../helpers.js';

interface SoulseekTestClient extends SoulseekClient {
  searches: Map<string, SlskdSearchState>;
  transfers: SlskdTransfer[];
  calls: { method: string; input: unknown }[];
  unavailable: boolean;
}

function fakeClient(): SoulseekTestClient {
  const client: SoulseekTestClient = {
    searches: new Map(),
    transfers: [],
    calls: [],
    unavailable: false,
    async startSearch(input) {
      client.calls.push({ method: 'startSearch', input });
      if (client.unavailable) throw new SoulseekUnavailableError('network');
      const state: SlskdSearchState = {
        id: input.id,
        query: input.query,
        isComplete: false,
        responses: [],
      };
      client.searches.set(input.id, state);
      return state;
    },
    async getSearch(id) {
      client.calls.push({ method: 'getSearch', input: { id } });
      if (client.unavailable) throw new SoulseekUnavailableError('timeout');
      return client.searches.get(id) ?? null;
    },
    async enqueueDownload(input) {
      client.calls.push({ method: 'enqueueDownload', input });
      return { enqueued: true, failures: [] };
    },
    async listDownloads() {
      client.calls.push({ method: 'listDownloads', input: {} });
      if (client.unavailable) throw new SoulseekUnavailableError('network');
      return client.transfers;
    },
    async cancelDownload(input) {
      client.calls.push({ method: 'cancelDownload', input });
      if (client.unavailable) throw new SoulseekUnavailableError('network');
    },
  };
  return client;
}

const ENABLED = {
  soulseekEnabled: true,
  soulseekBaseUrl: 'http://slskd:5030',
};

let h: Harness;
let token: string;
let soulseek: SoulseekTestClient;
const enqueued: { queue: string; data: unknown }[] = [];

const EXAMPLE_RESPONSE = {
  username: 'peer_one',
  hasFreeUploadSlot: true,
  queueLength: 0,
  uploadSpeed: 1_250_000,
  files: [
    {
      filename: 'Music\\Aphex Twin\\Selected Ambient Works\\01 Xtal.flac',
      size: 5_015_488,
      extension: 'flac',
      bitRate: 812,
      bitDepth: 16,
      length: 293,
      sampleRate: 44_100,
    },
  ],
};

beforeAll(async () => {
  soulseek = fakeClient();
  h = await createHarness({
    overrides: ENABLED,
    soulseek,
    wrapEnqueue: (base) => async (queue, data, options) => {
      enqueued.push({ queue, data });
      return base(queue, data, options);
    },
  });
  token = (await login(h.baseUrl)).accessToken;
});

afterAll(async () => {
  await h.close();
});

beforeEach(async () => {
  soulseek.calls = [];
  soulseek.unavailable = false;
  soulseek.searches.clear();
  soulseek.transfers = [];
  enqueued.length = 0;
  await h.sql`DELETE FROM soulseek_downloads`;
});

async function startSearchWithResults(
  filename = 'Music\\Aphex Twin\\Selected Ambient Works\\01 Xtal.flac',
): Promise<{
  searchId: string;
  resultId: string;
}> {
  const start = await call<{ searchId: string; state: string }>(
    h.baseUrl,
    'POST',
    '/soulseek/searches',
    { token, body: { query: 'aphex xtal' } },
  );
  expect(start.status).toBe(202);
  const searchId = start.body.searchId;
  const state = soulseek.searches.get(searchId)!;
  state.isComplete = true;
  state.responses = [
    {
      ...EXAMPLE_RESPONSE,
      files: [{ ...EXAMPLE_RESPONSE.files[0]!, filename }],
    },
  ];
  const poll = await call<{ results: { id: string; filename: string }[] }>(
    h.baseUrl,
    'GET',
    `/soulseek/searches/${searchId}`,
    { token },
  );
  expect(poll.status).toBe(200);
  expect(poll.body.results).toHaveLength(1);
  return { searchId, resultId: poll.body.results[0]!.id };
}

describe('Soulseek acquisition disabled', () => {
  it('omits the capability and answers 404 soulseek_disabled without spending quota', async () => {
    const disabled = await createHarness();
    try {
      const disabledToken = (await login(disabled.baseUrl)).accessToken;
      const info = await call<{ capabilities: string[]; features: { soulseek: boolean } }>(
        disabled.baseUrl,
        'GET',
        '/server/info',
        { token: disabledToken },
      );
      expect(info.body.capabilities).not.toContain('soulseek');
      expect(info.body.features.soulseek).toBe(false);
      for (let index = 0; index < 31; index += 1) {
        const response = await call<{ error: { code: string; details: { reason: string } } }>(
          disabled.baseUrl,
          'POST',
          '/soulseek/searches',
          { token: disabledToken, body: { query: 'xtal' } },
        );
        expect(response.status).toBe(404);
        expect(response.body.error.code).toBe('not_found');
        expect(response.body.error.details.reason).toBe('soulseek_disabled');
      }
    } finally {
      await disabled.close();
    }
  });
});

describe('Soulseek search', () => {
  it('advertises the capability and returns normalised results while polling', async () => {
    const info = await call<{ capabilities: string[]; features: { soulseek: boolean } }>(
      h.baseUrl,
      'GET',
      '/server/info',
      { token },
    );
    expect(info.body.capabilities).toContain('soulseek');
    expect(info.body.features.soulseek).toBe(true);

    const start = await call<{ searchId: string; state: string; results: unknown[] }>(
      h.baseUrl,
      'POST',
      '/soulseek/searches',
      { token, body: { query: '  aphex xtal  ' } },
    );
    expect(start.status).toBe(202);
    expect(start.headers.get('retry-after')).toBe('1');
    expect(start.body.state).toBe('running');
    const searchId = start.body.searchId;

    const state = soulseek.searches.get(searchId)!;
    state.responses = [EXAMPLE_RESPONSE];
    const running = await call<{ state: string; results: unknown[]; truncated: boolean }>(
      h.baseUrl,
      'GET',
      `/soulseek/searches/${searchId}`,
      { token },
    );
    expect(running.status).toBe(200);
    expect(running.body.state).toBe('running');
    expect(running.body.results).toHaveLength(1);

    state.isComplete = true;
    const complete = await call<{
      state: string;
      query: string;
      results: Record<string, unknown>[];
    }>(h.baseUrl, 'GET', `/soulseek/searches/${searchId}`, { token });
    expect(complete.body.state).toBe('complete');
    expect(complete.body.query).toBe('aphex xtal');
    expect(complete.body.results[0]).toMatchObject({
      username: 'peer_one',
      filename: '01 Xtal.flac',
      format: 'flac',
      sizeBytes: 5_015_488,
      bitrateKbps: 812,
      durationMs: 293_000,
      lossless: true,
    });
    expect(complete.body.results[0]).not.toHaveProperty('remoteFilename');
  });

  it('validates the query, returns 404 for unknown searches and 503 when slskd is down', async () => {
    const invalid = await call<{ error: { code: string } }>(h.baseUrl, 'POST', '/soulseek/searches', {
      token,
      body: { query: '   ' },
    });
    expect(invalid.status).toBe(422);
    expect(invalid.body.error.code).toBe('validation_failed');

    const unknown = await call<{ error: { code: string } }>(
      h.baseUrl,
      'GET',
      `/soulseek/searches/${uuidv7()}`,
      { token },
    );
    expect(unknown.status).toBe(404);
    expect(unknown.body.error.code).toBe('not_found');

    soulseek.unavailable = true;
    const down = await call<{ error: { code: string; details: { reason: string } } }>(
      h.baseUrl,
      'POST',
      '/soulseek/searches',
      { token, body: { query: 'xtal' } },
    );
    expect(down.status).toBe(503);
    expect(down.body.error.code).toBe('service_unavailable');
    expect(down.body.error.details.reason).toBe('soulseek_unavailable');
  });
});

describe('Soulseek downloads', () => {
  it('creates one durable download, dedupes an active result and enqueues the worker kick', async () => {
    const { searchId, resultId } = await startSearchWithResults();
    const created = await call<Record<string, unknown>>(h.baseUrl, 'POST', '/soulseek/downloads', {
      token,
      body: { searchId, resultId },
    });
    expect(created.status).toBe(202);
    expect(created.headers.get('retry-after')).toBe('1');
    expect(created.body).toMatchObject({
      status: 'queued',
      progress: 0,
      searchId,
      resultId,
      username: 'peer_one',
      filename: '01 Xtal.flac',
      format: 'flac',
      sizeBytes: 5_015_488,
      warnings: [],
      error: null,
      trackId: null,
      alreadyInLibrary: false,
      finishedAt: null,
    });
    const downloadId = created.body.downloadId as string;
    expect(enqueued).toContainEqual({
      queue: 'soulseek.download',
      data: { soulseekDownloadId: downloadId },
    });

    const duplicate = await call<{ downloadId: string }>(h.baseUrl, 'POST', '/soulseek/downloads', {
      token,
      body: { searchId, resultId },
    });
    expect(duplicate.status).toBe(202);
    expect(duplicate.body.downloadId).toBe(downloadId);
    const rows = await h.sql<{ count: number }[]>`SELECT count(*)::int AS count FROM soulseek_downloads`;
    expect(rows[0]?.count).toBe(1);

    const list = await call<{ items: { downloadId: string }[] }>(
      h.baseUrl,
      'GET',
      '/soulseek/downloads?limit=10',
      { token },
    );
    expect(list.body.items.map((item) => item.downloadId)).toEqual([downloadId]);
    const single = await call<{ downloadId: string }>(
      h.baseUrl,
      'GET',
      `/soulseek/downloads/${downloadId}`,
      { token },
    );
    expect(single.body.downloadId).toBe(downloadId);
  });

  it('rejects an unknown search result and caps active downloads', async () => {
    const { searchId } = await startSearchWithResults();
    const missing = await call<{ error: { code: string } }>(
      h.baseUrl,
      'POST',
      '/soulseek/downloads',
      { token, body: { searchId, resultId: 'f'.repeat(32) } },
    );
    expect(missing.status).toBe(404);
    expect(missing.body.error.code).toBe('not_found');

    const username = 'peer_one';
    for (let index = 0; index < 10; index += 1) {
      await h.sql`
        INSERT INTO soulseek_downloads (
          id, status, progress, search_id, result_id, username, remote_filename, display_filename,
          folder, extension, size_bytes
        ) VALUES (
          ${uuidv7()}, 'queued', 0, ${searchId}, ${String(index).padStart(32, 'a')}, ${username},
          'remote.flac', 'remote.flac', '', 'flac', 10
        )
      `;
    }
    const capped = await call<{ error: { code: string; details: { reason: string } } }>(
      h.baseUrl,
      'POST',
      '/soulseek/downloads',
      { token, body: { searchId, resultId: 'f'.repeat(32) } },
    );
    // Even a valid result is refused while ten records are active.
    const poll = await call<{ results: { id: string }[] }>(
      h.baseUrl,
      'GET',
      `/soulseek/searches/${searchId}`,
      { token },
    );
    const cappedWithValid = await call<{ error: { code: string; details: { reason: string } } }>(
      h.baseUrl,
      'POST',
      '/soulseek/downloads',
      { token, body: { searchId, resultId: poll.body.results[0]!.id } },
    );
    expect(capped.status).toBe(404);
    expect(cappedWithValid.status).toBe(429);
    expect(cappedWithValid.body.error.details.reason).toBe('too_many_active_downloads');
  });

  it('confirms a flagged download, cancels an active one and retries a failed one', async () => {
    const { searchId, resultId } = await startSearchWithResults();
    const created = await call<{ downloadId: string }>(h.baseUrl, 'POST', '/soulseek/downloads', {
      token,
      body: { searchId, resultId },
    });
    const downloadId = created.body.downloadId;
    await h.sql`
      UPDATE soulseek_downloads
      SET status = 'awaiting_confirmation', progress = 100, bytes_transferred = size_bytes,
          warnings = '[{"code":"suspected_lossy_source","message":"This lossless file looks like it was made from a lossy source.","detectedCutoffHz":16000}]'::jsonb
      WHERE id = ${downloadId}
    `;
    const flagged = await call<{ status: string; warnings: { code: string; detectedCutoffHz: number }[] }>(
      h.baseUrl,
      'GET',
      `/soulseek/downloads/${downloadId}`,
      { token },
    );
    expect(flagged.body.status).toBe('awaiting_confirmation');
    expect(flagged.body.warnings[0]).toMatchObject({
      code: 'suspected_lossy_source',
      detectedCutoffHz: 16000,
    });

    const confirmed = await call<{ status: string }>(
      h.baseUrl,
      'POST',
      `/soulseek/downloads/${downloadId}/confirm`,
      { token },
    );
    expect(confirmed.status).toBe(202);
    expect(confirmed.body.status).toBe('importing');
    const again = await call<{ error: { code: string } }>(
      h.baseUrl,
      'POST',
      `/soulseek/downloads/${downloadId}/confirm`,
      { token },
    );
    expect(again.status).toBe(409);

    // Cancel an awaiting-confirmation record and remove its staged bytes.
    const other = await startSearchWithResults(
      'Music\\Aphex Twin\\Selected Ambient Works\\02 Tha.flac',
    );
    const second = await call<{ downloadId: string }>(h.baseUrl, 'POST', '/soulseek/downloads', {
      token,
      body: { searchId: other.searchId, resultId: other.resultId },
    });
    const secondId = second.body.downloadId;
    await h.sql`
      UPDATE soulseek_downloads
      SET status = 'awaiting_confirmation', warnings = '[]'::jsonb,
          batch_id = ${uuidv7()}
      WHERE id = ${secondId}
    `;
    const stage = join(h.config.soulseekDownloadsDir, '..', 'staged', secondId);
    await mkdir(stage, { recursive: true });
    await writeFile(join(stage, 'source.flac'), await readFile(new URL('../../../../test/fixtures/01-test-track.flac', import.meta.url)));
    const cancelled = await call<{ status: string }>(
      h.baseUrl,
      'POST',
      `/soulseek/downloads/${secondId}/cancel`,
      { token },
    );
    expect(cancelled.status).toBe(200);
    expect(cancelled.body.status).toBe('cancelled');
    await expect(readFile(join(stage, 'source.flac'))).rejects.toThrow();
    const cancelledAgain = await call<{ status: string }>(
      h.baseUrl,
      'POST',
      `/soulseek/downloads/${secondId}/cancel`,
      { token },
    );
    expect(cancelledAgain.body.status).toBe('cancelled');
    const cancelImporting = await call<{ error: { code: string } }>(
      h.baseUrl,
      'POST',
      `/soulseek/downloads/${downloadId}/cancel`,
      { token },
    );
    expect(cancelImporting.status).toBe(409);

    await h.sql`
      UPDATE soulseek_downloads SET status = 'failed', error_code = 'file_damaged',
        error_message = 'The file is damaged and could not be repaired.', finished_at = now()
      WHERE id = ${secondId}
    `;
    const retried = await call<{ status: string; progress: number; error: unknown }>(
      h.baseUrl,
      'POST',
      `/soulseek/downloads/${secondId}/retry`,
      { token },
    );
    expect(retried.status).toBe(202);
    expect(retried.body).toMatchObject({ status: 'queued', progress: 0, error: null });
    const nonRetryable = await call<{ error: { code: string } }>(
      h.baseUrl,
      'POST',
      `/soulseek/downloads/${secondId}/retry`,
      { token },
    );
    expect(nonRetryable.status).toBe(409);
  });

  it('cancels the slskd transfer by batch id when the client cancels a downloading record', async () => {
    const { searchId, resultId } = await startSearchWithResults();
    const created = await call<{ downloadId: string }>(h.baseUrl, 'POST', '/soulseek/downloads', {
      token,
      body: { searchId, resultId },
    });
    const downloadId = created.body.downloadId;
    const batchId = uuidv7();
    const transferId = uuidv7();
    await h.sql`
      UPDATE soulseek_downloads SET status = 'downloading', batch_id = ${batchId}, transfer_id = ${transferId}
      WHERE id = ${downloadId}
    `;
    soulseek.transfers = [
      {
        id: transferId,
        batchId,
        username: 'peer_one',
        filename: 'Music\\Aphex Twin\\01 Xtal.flac',
        size: 5_015_488,
        state: 'InProgress',
        bytesTransferred: 1024,
        percentComplete: 0,
        placeInQueue: null,
        exception: null,
      },
    ];
    const cancelled = await call<{ status: string }>(
      h.baseUrl,
      'POST',
      `/soulseek/downloads/${downloadId}/cancel`,
      { token },
    );
    expect(cancelled.status).toBe(200);
    expect(cancelled.body.status).toBe('cancelled');
    expect(soulseek.calls).toContainEqual({
      method: 'cancelDownload',
      input: { username: 'peer_one', transferId },
    });
  });
});
