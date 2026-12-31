/**
 * SECURITY invariant 1 — "every `/api/v1` route requires a valid access token
 * except `POST /auth/login`, `POST /auth/refresh`, `GET /health`, and the
 * refresh-token routes", plus SEC-22's "no anonymous media route exists".
 *
 * The sweep is by route class, not by handler: a route added without the auth
 * hook is the failure this file exists to catch.
 *
 * `/health/ready` and `/server/info` are in the list because the contract marks
 * them as authenticated (`docs/api/openapi.yaml`, `getReadiness`,
 * `getServerInfo`). SECURITY invariant 1 used to call them public; the 2026-12-20
 * audit removed that claim, so invariant 1, the contract and this list now
 * agree (pinned by `scripts/docs-truth-audit-limits.test.ts`).
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { call, createHarness, login, type Harness } from '../helpers.js';

interface ErrorBody {
  error: { code: string };
}

const TRACK = '0194d3f2-8f1a-7c3e-9b6d-2a4f5c8e1a11';
const UPLOAD = '0194d3f2-8f1a-7c3e-9b6d-2a4f5c8e1a12';
const PLAYLIST = '0194d3f2-8f1a-7c3e-9b6d-2a4f5c8e1a13';
const PLAYLIST_ITEM = '0194d3f2-8f1a-7c3e-9b6d-2a4f5c8e1a16';
const COLLECTION = '0194d3f2-8f1a-7c3e-9b6d-2a4f5c8e1a14';
const GENRE = '0194d3f2-8f1a-7c3e-9b6d-2a4f5c8e1a15';
const IMPORT = '0194d3f2-8f1a-7c3e-9b6d-2a4f5c8e1a16';

const PROTECTED: { method: string; path: string }[] = [
  { method: 'GET', path: '/auth/me' },
  { method: 'POST', path: '/auth/logout' },
  { method: 'GET', path: '/health/ready' },
  { method: 'GET', path: '/server/info' },
  { method: 'GET', path: '/server/stats' },
  { method: 'GET', path: '/server/stats/tracks' },
  { method: 'GET', path: '/server/stats/albums' },
  { method: 'GET', path: '/server/stats/artists' },
  { method: 'GET', path: '/server/stats/year-in-review' },
  { method: 'GET', path: '/server/playback' },
  { method: 'GET', path: '/library/organise/plan' },
  { method: 'POST', path: '/library/organise/apply' },
  { method: 'GET', path: '/recommendations/radio' },
  { method: 'GET', path: '/recommendations/forgotten' },
  { method: 'GET', path: '/recommendations/discovery' },
  { method: 'GET', path: '/tracks' },
  { method: 'GET', path: `/tracks/${TRACK}` },
  { method: 'PATCH', path: `/tracks/${TRACK}` },
  { method: 'DELETE', path: `/tracks/${TRACK}` },
  { method: 'POST', path: '/tracks/delete' },
  { method: 'GET', path: `/tracks/${TRACK}/stream` },
  { method: 'HEAD', path: `/tracks/${TRACK}/stream` },
  { method: 'GET', path: `/tracks/${TRACK}/download` },
  { method: 'GET', path: `/tracks/${TRACK}/cover` },
  { method: 'GET', path: '/albums' },
  { method: 'GET', path: `/albums/${TRACK}` },
  { method: 'GET', path: `/albums/${TRACK}/cover` },
  { method: 'POST', path: `/albums/${TRACK}/enrich` },
  { method: 'GET', path: '/artists' },
  { method: 'GET', path: `/artists/${TRACK}` },
  { method: 'GET', path: `/artists/${TRACK}/related` },
  { method: 'GET', path: `/artists/${TRACK}/image` },
  { method: 'POST', path: `/artists/${TRACK}/enrich` },
  { method: 'POST', path: `/tracks/${TRACK}/enrich` },
  { method: 'GET', path: `/tracks/${TRACK}/lyrics` },
  { method: 'POST', path: `/tracks/${TRACK}/lyrics/refresh` },
  { method: 'GET', path: '/genres' },
  { method: 'PATCH', path: `/genres/${GENRE}` },
  { method: 'GET', path: '/collections' },
  { method: 'GET', path: `/collections/${COLLECTION}/tracks` },
  { method: 'GET', path: '/playlists' },
  { method: 'POST', path: '/playlists' },
  { method: 'POST', path: '/playlists/mutations' },
  { method: 'GET', path: `/playlists/${PLAYLIST}` },
  { method: 'PATCH', path: `/playlists/${PLAYLIST}` },
  { method: 'DELETE', path: `/playlists/${PLAYLIST}` },
  { method: 'GET', path: `/playlists/${PLAYLIST}/items` },
  { method: 'POST', path: `/playlists/${PLAYLIST}/items` },
  { method: 'PATCH', path: `/playlists/${PLAYLIST}/items` },
  { method: 'DELETE', path: `/playlists/${PLAYLIST}/items/${PLAYLIST_ITEM}` },
  { method: 'POST', path: '/playback/events' },
  { method: 'POST', path: '/uploads' },
  { method: 'GET', path: `/uploads/${UPLOAD}` },
  { method: 'PUT', path: `/uploads/${UPLOAD}/chunks/0` },
  { method: 'DELETE', path: `/uploads/${UPLOAD}` },
  { method: 'POST', path: `/uploads/${UPLOAD}/complete` },
  { method: 'GET', path: `/imports/${IMPORT}` },
  { method: 'GET', path: '/imports' },
  { method: 'POST', path: '/imports' },
  { method: 'GET', path: '/search' },
  { method: 'POST', path: '/soulseek/searches' },
  { method: 'GET', path: `/soulseek/searches/${IMPORT}` },
  { method: 'GET', path: '/soulseek/downloads' },
  { method: 'POST', path: '/soulseek/downloads' },
  { method: 'GET', path: `/soulseek/downloads/${IMPORT}` },
  { method: 'POST', path: `/soulseek/downloads/${IMPORT}/confirm` },
  { method: 'POST', path: `/soulseek/downloads/${IMPORT}/cancel` },
  { method: 'POST', path: `/soulseek/downloads/${IMPORT}/retry` },
];

const PUBLIC = [
  { method: 'POST', path: '/auth/login' },
  { method: 'POST', path: '/auth/refresh' },
  { method: 'GET', path: '/health' },
];

let h: Harness;
let token: string;

/**
 * Route template key: Fastify params (`:id`) and the concrete ids used in
 * `PROTECTED`/`PUBLIC` collapse to the same segment, so a registered route
 * can be matched against the hand-written sweep lists.
 */
const UUID_SEGMENT = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
function templateKey(method: string, path: string): string {
  const template = path
    .split('/')
    .map((segment) =>
      segment.startsWith(':') || UUID_SEGMENT.test(segment) || /^\d+$/.test(segment)
        ? '*'
        : segment,
    )
    .join('/');
  return `${method} ${template}`;
}

beforeAll(async () => {
  h = await createHarness();
  token = (await login(h.baseUrl)).accessToken;
});

afterAll(async () => {
  await h.close();
});

describe('invariant 1: authentication on every route', () => {
  it('covers every registered /api/v1 route in the sweep or the public list', () => {
    // The lists above are hand-written; this assertion is what stops a new
    // route from silently falling outside them (the M3/M4 routes did once:
    // stats detail, playback resume, organise and recommendations were
    // registered and authenticated, but absent from PROTECTED).
    const covered = new Set(PROTECTED.map((route) => templateKey(route.method, route.path)));
    const publicKeys = new Set(PUBLIC.map((route) => templateKey(route.method, route.path)));
    for (const route of h.app.berryRoutes) {
      if (!route.url.startsWith('/api/v1')) continue;
      const key = templateKey(route.method, route.url.slice('/api/v1'.length));
      if (publicKeys.has(key)) continue;
      expect(covered.has(key), `${key} is registered but missing from PROTECTED`).toBe(true);
    }
  });

  it('refuses every protected route without an Authorization header', async () => {
    for (const route of PROTECTED) {
      const response = await call<ErrorBody>(h.baseUrl, route.method, route.path);
      expect(response.status, `${route.method} ${route.path}`).toBe(401);
      // HEAD answers carry no body by definition; every other method answers the
      // documented envelope.
      if (route.method !== 'HEAD') {
        expect(response.body.error.code, `${route.method} ${route.path}`).toBe('unauthorized');
      }
    }
  });

  it('refuses every protected route with a malformed or unknown bearer value', async () => {
    for (const route of PROTECTED) {
      for (const header of ['Bearer ', 'Bearer not-a-token', 'Basic dXNlcjpwYXNz', 'bearer lowercase']) {
        const response = await call<ErrorBody>(h.baseUrl, route.method, route.path, {
          headers: { authorization: header },
        });
        expect(response.status, `${route.method} ${route.path} (${header})`).toBe(401);
      }
    }
  });

  it('lets a valid token through to the handler on every protected route', async () => {
    for (const route of PROTECTED) {
      const response = await call(h.baseUrl, route.method, route.path, { token });
      expect(response.status, `${route.method} ${route.path}`).not.toBe(401);
    }
  }, 60_000);

  it('keeps the three public routes reachable without a token', async () => {
    for (const route of PUBLIC) {
      const response = await call(
        h.baseUrl,
        route.method,
        route.path,
        route.method === 'POST'
          ? { body: route.path === '/auth/login' ? { email: 'x@y.z', password: 'nope-nope-nope' } : {} }
          : {},
      );
      expect(response.status, `${route.method} ${route.path}`).not.toBe(401);
    }
    await h.sql`DELETE FROM login_failures`;
    const anonymous = await call<ErrorBody>(h.baseUrl, 'GET', '/search');
    expect(anonymous.status).toBe(401);
    expect(anonymous.body.error.code).toBe('unauthorized');
  });
});
