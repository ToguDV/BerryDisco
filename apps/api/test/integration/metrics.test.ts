import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { call, createHarness, login, uploadFixture, type Harness } from '../helpers.js';

const TOKEN = 'metrics-token-0123456789-abcdefghij';

function originOf(baseUrl: string): string {
  return baseUrl.replace(/\/api\/v1$/, '');
}

async function scrape(baseUrl: string, authorization?: string): Promise<Response> {
  return fetch(`${originOf(baseUrl)}/metrics`, {
    headers: authorization ? { authorization } : {},
  });
}

describe('GET /metrics when disabled', () => {
  let h: Harness;
  beforeAll(async () => {
    h = await createHarness();
  });
  afterAll(async () => {
    await h.close();
  });

  it('is not registered at all, even with a bearer token', async () => {
    const token = (await login(h.baseUrl)).accessToken;
    // The route table is the evidence, not just the 404: the catch-all answers
    // this path exactly as it answers any other unknown URL.
    expect(h.app.berryRoutes.some((route) => route.url === '/metrics')).toBe(false);
    const response = await scrape(h.baseUrl, `Bearer ${token}`);
    expect(response.status).toBe(404);
    const body = (await response.json()) as { error: { code: string } };
    expect(body.error.code).toBe('not_found');
  });
});

describe('GET /metrics when enabled', () => {
  let h: Harness;
  beforeAll(async () => {
    h = await createHarness({
      overrides: { METRICS_ENABLED: true, METRICS_TOKEN: TOKEN },
    });
  });
  afterAll(async () => {
    await h.close();
  });

  it('rejects a missing or wrong token instead of exposing the series', async () => {
    const missing = await scrape(h.baseUrl);
    expect(missing.status).toBe(401);
    expect(((await missing.json()) as { error: { code: string } }).error.code).toBe('unauthorized');

    const wrong = await scrape(h.baseUrl, 'Bearer not-the-metrics-token');
    expect(wrong.status).toBe(401);
  });

  it('gives failed guesses their own budget and still serves the real token', async () => {
    // Without a failure bucket a wrong token answers 401 forever: a free oracle. With one, the
    // 31st failure in the window answers 429 (the success bucket above is untouched either way).
    const statuses: number[] = [];
    for (let attempt = 0; attempt < 60; attempt += 1) {
      const response = await scrape(h.baseUrl, `Bearer wrong-token-${attempt}`);
      statuses.push(response.status);
      if (response.status === 429) break;
    }
    expect(statuses).toContain(401);
    expect(statuses.at(-1)).toBe(429);

    // The failure bucket is keyed separately: a correct token is never locked out by it.
    const ok = await scrape(h.baseUrl, `Bearer ${TOKEN}`);
    expect(ok.status).toBe(200);
  });

  it('serves the documented families in Prometheus text format', async () => {
    const token = (await login(h.baseUrl)).accessToken;
    await fetch(`${h.baseUrl}/server/info`, {
      headers: { authorization: `Bearer ${token}` },
    });

    const response = await scrape(h.baseUrl, `Bearer ${TOKEN}`);
    expect(response.status).toBe(200);
    expect(response.headers.get('content-type')).toContain('text/plain; version=0.0.4');
    expect(response.headers.get('cache-control')).toBe('no-store');
    const text = await response.text();

    expect(text).toContain('# TYPE berrydisco_http_requests_total counter');
    // Templated route, never the raw path (OBSERVABILITY §6 cardinality rule).
    expect(text).toMatch(
      /berrydisco_http_requests_total\{method="GET",route="\/api\/v1\/server\/info",status="200"\} \d+/,
    );
    expect(text).toContain('berrydisco_http_request_duration_seconds_bucket{le="+Inf",method="GET",route="/api/v1/server/info"}');
    expect(text).toContain('berrydisco_library_tracks 0');
    expect(text).toContain('berrydisco_queue_depth{queue="import.upload"} 0');
    expect(text).toContain('berrydisco_jobs_in_flight{queue="import.upload"} 0');
    expect(text).toContain('berrydisco_inbox_bytes 0');
    expect(text).toContain('berrydisco_ready 1');
    // At least the connection serving this scrape is visible to the API's pool.
    expect(text).toMatch(/berrydisco_db_pool_connections\{state="(active|idle|waiting)"\} \d+/);
  });

  it('counts stream requests and bytes by Range kind, with no raw path label', async () => {
    // The families always render HELP/TYPE, so asserting the TYPE lines alone
    // proves nothing about `routes/stream.ts`. Move real bytes and read the
    // series back.
    const token = (await login(h.baseUrl)).accessToken;
    await uploadFixture(h.baseUrl, token, '01-test-track.flac');
    const tracks = await call<{ items: { id: string }[] }>(h.baseUrl, 'GET', '/tracks', { token });
    const trackId = tracks.body.items[0]!.id;

    const full = await fetch(`${h.baseUrl}/tracks/${trackId}/stream`, {
      headers: { authorization: `Bearer ${token}` },
    });
    expect(full.status).toBe(200);
    const size = Number(full.headers.get('content-length'));
    await full.arrayBuffer();

    const partial = await fetch(`${h.baseUrl}/tracks/${trackId}/stream`, {
      headers: { authorization: `Bearer ${token}`, range: 'bytes=0-1023' },
    });
    expect(partial.status).toBe(206);
    await partial.arrayBuffer();

    const response = await scrape(h.baseUrl, `Bearer ${TOKEN}`);
    const text = await response.text();
    expect(text).toContain('berrydisco_stream_range_requests_total{kind="full"} 1');
    expect(text).toContain('berrydisco_stream_range_requests_total{kind="range"} 1');
    expect(text).toContain(`berrydisco_stream_bytes_total{partial="false"} ${size}`);
    expect(text).toContain('berrydisco_stream_bytes_total{partial="true"} 1024');
    expect(text).not.toMatch(/route="\/api\/v1\/tracks\/[0-9a-f-]{36}/);
  });
});
