/**
 * SECURITY §6.6 / ADR-0024 — outbound enrichment guard and the default-off server.
 *
 * Every proxy case uses the fake DNS and fake transport seams: no test in this file
 * touches the network, and the default harness never constructs a MusicBrainz client.
 */
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import {
  ENRICHMENT_MAX_RESPONSE_BYTES,
  ENRICHMENT_TIMEOUT_MS,
  EnrichmentUnavailableError,
  SerializedRateLimiter,
  createSafeEnrichmentHttpClient,
  type EnrichmentDnsLookup,
  type OutboundHttpRequest,
  type OutboundHttpResponse,
  type OutboundTransport,
  type ResolvedAddress,
} from '../../src/lib/enrichment.js';
import { call, createHarness, login, type Harness } from '../helpers.js';

interface FakeResponse {
  response: OutboundHttpResponse;
  destroyed: () => boolean;
}

function fakeResponse(
  statusCode: number,
  body: string | Buffer = '',
  headers: Record<string, string> = {},
): FakeResponse {
  let isDestroyed = false;
  const chunks: Buffer[] = [Buffer.isBuffer(body) ? body : Buffer.from(body)];
  return {
    destroyed: () => isDestroyed,
    response: {
      statusCode,
      headers,
      body: (async function* () {
        for (const chunk of chunks) yield chunk;
      })(),
      destroy: () => {
        isDestroyed = true;
      },
    },
  };
}

function streamingResponse(
  statusCode: number,
  chunks: Uint8Array[],
  headers: Record<string, string> = {},
): FakeResponse {
  let isDestroyed = false;
  return {
    destroyed: () => isDestroyed,
    response: {
      statusCode,
      headers,
      body: (async function* () {
        for (const chunk of chunks) yield chunk;
      })(),
      destroy: () => {
        isDestroyed = true;
      },
    },
  };
}

function recordingTransport(
  handler: (request: OutboundHttpRequest) => OutboundHttpResponse | Promise<OutboundHttpResponse>,
): { calls: OutboundHttpRequest[]; transport: OutboundTransport } {
  const calls: OutboundHttpRequest[] = [];
  return {
    calls,
    transport: async (request) => {
      calls.push(request);
      return handler(request);
    },
  };
}

const publicDns: EnrichmentDnsLookup = async () => [{ address: '93.184.216.34', family: 4 }];
const noWait = (): SerializedRateLimiter => new SerializedRateLimiter(0);

function guardClient(
  dnsLookup: EnrichmentDnsLookup,
  transport: OutboundTransport,
): ReturnType<typeof createSafeEnrichmentHttpClient> {
  return createSafeEnrichmentHttpClient({ dnsLookup, transport, rateLimiter: noWait() });
}

const BLOCKED_ADDRESSES: Array<[string, number]> = [
  ['127.0.0.1', 4],
  ['10.1.2.3', 4],
  ['172.16.0.1', 4],
  ['192.168.1.1', 4],
  ['169.254.169.254', 4],
  ['100.64.0.1', 4],
  ['0.0.0.0', 4],
  ['224.0.0.1', 4],
  ['240.0.0.1', 4],
  ['::1', 6],
  ['fd00::1', 6],
  ['fe80::1', 6],
  ['ff02::1', 6],
  ['::ffff:127.0.0.1', 6],
  ['::ffff:10.0.0.1', 6],
  ['64:ff9b::7f00:1', 6],
  ['64:ff9b::808:808', 6],
  ['64:ff9b:1::1', 6],
  ['2002:7f00:1::1', 6],
  ['2001::1', 6],
  ['2001:2::1', 6],
  ['2001:10::1', 6],
  ['2001:20::1', 6],
  ['3fff::1', 6],
  ['5f00::1', 6],
];

describe('SECURITY §6.6 outbound guard', () => {
  it('refuses non-https schemes, non-allow-listed hosts, credentials and odd ports', async () => {
    const { calls, transport } = recordingTransport(() => fakeResponse(200, '{}').response);
    const cases: Array<{ url: string; reason: string }> = [
      { url: 'http://musicbrainz.org/ws/2/artist', reason: 'blocked_scheme' },
      { url: 'https://evil.test/ws/2/artist', reason: 'blocked_host' },
      { url: 'https://sub.musicbrainz.org/ws/2/artist', reason: 'blocked_host' },
      { url: 'https://musicbrainz.org.evil.test/ws/2/artist', reason: 'blocked_host' },
      { url: 'https://musicbrainz.org@evil.test/ws/2/artist', reason: 'credentials_not_allowed' },
      { url: 'https://user:pass@musicbrainz.org/ws/2/artist', reason: 'credentials_not_allowed' },
      { url: 'https://musicbrainz.org:8443/ws/2/artist', reason: 'blocked_port' },
    ];
    for (const entry of cases) {
      const client = guardClient(publicDns, transport);
      await expect(client.fetchJson(entry.url), entry.url).rejects.toMatchObject({
        name: 'EnrichmentUnavailableError',
        reason: entry.reason,
      });
    }
    expect(calls).toHaveLength(0);
  });

  it('refuses every private, loopback, link-local, CGNAT, ULA and mapped resolved address', async () => {
    for (const [address, family] of BLOCKED_ADDRESSES) {
      const { calls, transport } = recordingTransport(() => fakeResponse(200, '{}').response);
      const dns: EnrichmentDnsLookup = async () => [{ address, family }];
      const client = guardClient(dns, transport);
      await expect(
        client.fetchJson('https://musicbrainz.org/ws/2/artist'),
        address,
      ).rejects.toMatchObject({ reason: 'blocked_address', name: 'EnrichmentUnavailableError' });
      expect(calls, address).toHaveLength(0);
    }
  });

  it('rejects a hostname when any resolved address is non-public, even if the first is public', async () => {
    const { calls, transport } = recordingTransport(() => fakeResponse(200, '{}').response);
    const dns: EnrichmentDnsLookup = async () => [
      { address: '93.184.216.34', family: 4 },
      { address: '10.0.0.1', family: 4 },
    ];
    const client = guardClient(dns, transport);
    await expect(client.fetchJson('https://musicbrainz.org/ws/2/artist')).rejects.toMatchObject({
      reason: 'blocked_address',
    });
    expect(calls).toHaveLength(0);
  });

  it('rejects a DNS failure before any transport call', async () => {
    const { calls, transport } = recordingTransport(() => fakeResponse(200, '{}').response);
    const dns: EnrichmentDnsLookup = async () => {
      throw new Error('ENOTFOUND');
    };
    const client = guardClient(dns, transport);
    await expect(client.fetchJson('https://musicbrainz.org/ws/2/artist')).rejects.toMatchObject({
      reason: 'dns_error',
    });
    expect(calls).toHaveLength(0);
  });

  it('connects only to a validated public address and carries the allow-listed hostname', async () => {
    const { calls, transport } = recordingTransport(() => fakeResponse(200, '{"ok":true}').response);
    const client = guardClient(publicDns, transport);
    await expect(client.fetchJson('https://musicbrainz.org/ws/2/artist')).resolves.toEqual({
      ok: true,
    });
    expect(calls).toHaveLength(1);
    expect(calls[0]!.address).toBe('93.184.216.34');
    expect(calls[0]!.url.hostname).toBe('musicbrainz.org');
  });

  it('allows at most two redirects and revalidates each hop', async () => {
    let count = 0;
    const allowed = recordingTransport(() => {
      count += 1;
      if (count === 1) return fakeResponse(302, '', { location: 'https://musicbrainz.org/hop-1' }).response;
      if (count === 2) return fakeResponse(301, '', { location: '/hop-2' }).response;
      return fakeResponse(200, '{"ok":true}').response;
    });
    const client = guardClient(publicDns, allowed.transport);
    await expect(client.fetchJson('https://musicbrainz.org/start')).resolves.toEqual({ ok: true });
    expect(allowed.calls).toHaveLength(3);

    const overLimit = recordingTransport(() =>
      fakeResponse(302, '', { location: 'https://musicbrainz.org/loop' }).response,
    );
    const limited = guardClient(publicDns, overLimit.transport);
    await expect(limited.fetchJson('https://musicbrainz.org/start')).rejects.toMatchObject({
      reason: 'too_many_redirects',
    });
    expect(overLimit.calls).toHaveLength(3);
  });

  it('refuses a redirect to a disallowed host, scheme or credentials', async () => {
    for (const location of [
      'https://evil.test/steal',
      'http://musicbrainz.org/plaintext',
      'https://user:pass@musicbrainz.org/creds',
    ]) {
      const { calls, transport } = recordingTransport(() =>
        fakeResponse(302, '', { location }).response,
      );
      const client = guardClient(publicDns, transport);
      await expect(client.fetchJson('https://musicbrainz.org/start'), location).rejects.toBeInstanceOf(
        EnrichmentUnavailableError,
      );
      expect(calls, location).toHaveLength(1);
    }
  });

  it('re-resolves and re-validates DNS for a redirect to another allow-listed host', async () => {
    const seen: string[] = [];
    const dns: EnrichmentDnsLookup = async (hostname) => {
      seen.push(hostname);
      if (hostname === 'coverartarchive.org') {
        return [{ address: '10.0.0.5', family: 4 }] satisfies ResolvedAddress[];
      }
      return [{ address: '93.184.216.34', family: 4 }];
    };
    const { calls, transport } = recordingTransport(() =>
      fakeResponse(302, '', { location: 'https://coverartarchive.org/next' }).response,
    );
    const client = guardClient(dns, transport);
    await expect(client.fetchJson('https://musicbrainz.org/start')).rejects.toMatchObject({
      reason: 'blocked_address',
    });
    expect(seen).toEqual(['musicbrainz.org', 'coverartarchive.org']);
    expect(calls).toHaveLength(1);
  });

  it('enforces the 10 MiB response cap and destroys an oversized stream', async () => {
    const chunk = Buffer.alloc(1024 * 1024);
    const chunks = Array.from({ length: 11 }, () => chunk);
    const oversized = streamingResponse(200, chunks);
    const { transport } = recordingTransport(() => oversized.response);
    const client = guardClient(publicDns, transport);
    await expect(client.fetchJson('https://musicbrainz.org/ws/2/artist')).rejects.toMatchObject({
      reason: 'response_too_large',
      name: 'EnrichmentUnavailableError',
    });
    expect(ENRICHMENT_MAX_RESPONSE_BYTES).toBe(10 * 1024 * 1024);
    expect(oversized.destroyed()).toBe(true);
  });

  it('enforces the 5 s timeout on a hanging outbound request', async () => {
    vi.useFakeTimers();
    try {
      const { transport } = recordingTransport(
        () => new Promise<OutboundHttpResponse>(() => undefined),
      );
      const client = guardClient(publicDns, transport);
      const pending = client.fetchText('https://musicbrainz.org/ws/2/artist?query=secret-canary');
      const captured = pending.then(
        () => null,
        (error: unknown) => error,
      );
      await vi.advanceTimersByTimeAsync(0);
      await vi.advanceTimersByTimeAsync(ENRICHMENT_TIMEOUT_MS);
      const error = await captured;
      expect(error).toBeInstanceOf(EnrichmentUnavailableError);
      expect((error as EnrichmentUnavailableError).reason).toBe('timeout');
      expect((error as Error).message).toBe('MusicBrainz did not answer.');
      expect((error as Error).message).not.toContain('secret-canary');
      expect(ENRICHMENT_TIMEOUT_MS).toBe(5000);
    } finally {
      vi.useRealTimers();
    }
  });
});

describe('ADR-0024 enrichment is off by default', () => {
  let h: Harness;
  let token: string;

  beforeAll(async () => {
    h = await createHarness();
    token = (await login(h.baseUrl)).accessToken;
  });

  afterAll(async () => {
    await h.close();
  });

  it('advertises no enrichment capability and externalEnrichment false', async () => {
    const response = await call<{
      capabilities: string[];
      features: { externalEnrichment: boolean };
    }>(h.baseUrl, 'GET', '/server/info', { token });
    expect(response.status).toBe(200);
    expect(response.body.capabilities).not.toContain('enrichment.musicbrainz');
    expect(response.body.features.externalEnrichment).toBe(false);
  });

  it('answers 404 not_found with reason enrichment_disabled on every enrich route', async () => {
    const id = randomUUID();
    for (const path of [
      `/artists/${id}/enrich`,
      `/albums/${id}/enrich`,
      `/tracks/${id}/enrich`,
    ]) {
      for (let attempt = 1; attempt <= 11; attempt += 1) {
        const response = await call<{
          error: { code: string; details?: { reason?: string } };
        }>(h.baseUrl, 'POST', path, { token });
        expect(response.status, `${path} request ${attempt}`).toBe(404);
        expect(response.body.error.code, `${path} request ${attempt}`).toBe('not_found');
        expect(response.body.error.details?.reason, `${path} request ${attempt}`).toBe(
          'enrichment_disabled',
        );
      }
    }
  });
});
