/**
 * SEC-24 — CORS is deny-by-default (SECURITY invariant 4, §7.2).
 *
 * There is no CSRF because there is no ambient credential: the API never reads a
 * token from a cookie or a query string (§7.2, SEC-25). What has to hold is that
 * a browser page on an origin outside `CORS_ORIGINS` gets no permission, and
 * that credentials are never granted even to an allowed origin.
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { call, createHarness, type Harness } from '../helpers.js';

const ALLOWED = 'app://berrydisco';
const EVIL = 'https://evil.example';

let allowListed: Harness;
let denyAll: Harness;

function preflight(h: Harness, origin: string): Promise<Response> {
  return fetch(`${h.baseUrl}/tracks`, {
    method: 'OPTIONS',
    headers: {
      origin,
      'access-control-request-method': 'GET',
      'access-control-request-headers': 'authorization,content-type',
    },
  });
}

beforeAll(async () => {
  allowListed = await createHarness({ corsOrigins: [ALLOWED, 'http://localhost:5173'] });
  denyAll = await createHarness({ corsOrigins: [] });
});

afterAll(async () => {
  await allowListed.close();
  await denyAll.close();
});

describe('SEC-24 CORS', () => {
  it('SEC-24 grants nothing to an origin outside the allow-list', async () => {
    const response = await preflight(allowListed, EVIL);
    expect(response.headers.get('access-control-allow-origin')).toBeNull();
    expect(response.headers.get('access-control-allow-credentials')).toBeNull();

    const simple = await fetch(`${allowListed.baseUrl}/health`, { headers: { origin: EVIL } });
    expect(simple.headers.get('access-control-allow-origin')).toBeNull();
  });

  it('SEC-24 echoes an allowed origin and never grants credentials', async () => {
    const response = await preflight(allowListed, ALLOWED);
    expect(response.headers.get('access-control-allow-origin')).toBe(ALLOWED);
    expect(response.headers.get('access-control-allow-credentials')).toBeNull();

    const simple = await fetch(`${allowListed.baseUrl}/health`, {
      headers: { origin: ALLOWED },
    });
    expect(simple.headers.get('access-control-allow-origin')).toBe(ALLOWED);
    expect(simple.headers.get('access-control-allow-credentials')).toBeNull();
  });

  it('SEC-24 allows the documented range headers and exposes Accept-Ranges (SECURITY §7.2)', async () => {
    const response = await fetch(`${allowListed.baseUrl}/tracks`, {
      method: 'OPTIONS',
      headers: {
        origin: ALLOWED,
        'access-control-request-method': 'GET',
        'access-control-request-headers': 'authorization,range,if-range',
      },
    });
    const allowed = (response.headers.get('access-control-allow-headers') ?? '')
      .split(',')
      .map((value) => value.trim().toLowerCase());
    expect(allowed).toEqual(expect.arrayContaining(['range', 'if-range']));

    const media = await fetch(`${allowListed.baseUrl}/health`, { headers: { origin: ALLOWED } });
    const exposed = (media.headers.get('access-control-expose-headers') ?? '')
      .split(',')
      .map((value) => value.trim().toLowerCase());
    expect(exposed).toContain('accept-ranges');
  });

  it('SEC-24 keeps Vary: Origin and adds Authorization when the allow-list is configured (SECURITY §7.1)', async () => {
    const response = await fetch(`${allowListed.baseUrl}/health`, { headers: { origin: ALLOWED } });
    const vary = (response.headers.get('vary') ?? '')
      .split(',')
      .map((value) => value.trim().toLowerCase());
    expect(vary).toEqual(expect.arrayContaining(['origin', 'authorization']));
  });

  it('SEC-24 sends no CORS headers at all when the allow-list is empty (the default)', async () => {
    const preflightResponse = await preflight(denyAll, EVIL);
    expect(preflightResponse.headers.get('access-control-allow-origin')).toBeNull();
    const response = await call(denyAll.baseUrl, 'GET', '/health');
    expect(response.status).toBe(200);
    expect(response.headers.get('access-control-allow-origin')).toBeNull();
  });
});
