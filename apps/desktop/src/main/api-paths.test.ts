/**
 * Gap 10: the desktop's route surface is generated from the same document as every other client.
 *
 * Three things are proved here.
 *
 * 1. The generated map is **current**. `apps/desktop/src/main/api-paths.g.ts` is compared against
 *    `docs/api/openapi.yaml` read in this run, so a contract change that was not regenerated fails
 *    here even before `pnpm verify`'s `git diff --exit-code` step gets a chance to.
 * 2. The helper **cannot** produce something the document does not have: `apiPath` only accepts a
 *    documented operation id, refuses a missing path parameter, and `resolveApiPath` (the IPC
 *    direction, where the renderer sends a path as a string) returns `null` for an unknown route.
 * 3. `api-client.ts` contains no hand-written URL. This is a source-level assertion, which needs
 *    justifying: the ban is on a *shape* (a leading-slash string literal), and a shape is not
 *    observable from behaviour — a hand-typed route still works for the route that exists, and the
 *    drift it causes (a path the document no longer has) is exactly what nothing at runtime can
 *    see until a user hits that screen. The scanner is proved to bite by running it over a planted
 *    snippet in the last test, so it is not a regex that has quietly stopped matching.
 */
import { readFile } from 'node:fs/promises';
import { describe, expect, it } from 'vitest';
import { parse } from 'yaml';
import { API_PATHS, apiPath, apiPathFor, apiQuery, resolveApiPath, type OperationId } from './api-paths.g.js';

const HTTP_METHODS = new Set(['get', 'put', 'post', 'delete', 'patch', 'head', 'options']);

/**
 * A quote immediately followed by `/`, except the two comment openers. Covers `'…'`, `"…"` and a
 * template literal `\`/api/v1/…\`` — the three ways a URL gets typed by hand.
 */
const LEADING_SLASH_LITERAL = /(['"`])\/(?![/\\*])/g;

/**
 * `source` with comments removed, string literals kept.
 *
 * Needed because a comment may *quote* a path (the header of `api-client.ts` says there is no
 * such literal, and has to spell one to say so). The walk is character by character rather than
 * a regex so that `//` inside a string does not start a comment and a quote inside a comment does
 * not start a string.
 */
function codeOnly(source: string): string {
  let out = '';
  let index = 0;
  while (index < source.length) {
    const rest = source[index] as string;
    const next = source[index + 1];
    if (rest === '/' && next === '/') {
      const end = source.indexOf('\n', index);
      index = end === -1 ? source.length : end;
      continue;
    }
    if (rest === '/' && next === '*') {
      const end = source.indexOf('*/', index + 2);
      index = end === -1 ? source.length : end + 2;
      // A comment is a token boundary, not nothing: `1/*x*/2` must not become `12`.
      out += ' ';
      continue;
    }
    if (rest === "'" || rest === '"' || rest === '`') {
      let cursor = index + 1;
      while (cursor < source.length) {
        const char = source[cursor] as string;
        if (char === '\\') {
          cursor += 2;
          continue;
        }
        if (char === rest) break;
        cursor += 1;
      }
      out += source.slice(index, cursor + 1);
      index = cursor + 1;
      continue;
    }
    out += rest;
    index += 1;
  }
  return out;
}

function findLeadingSlashLiterals(source: string): string[] {
  const code = codeOnly(source);
  return [...code.matchAll(LEADING_SLASH_LITERAL)].map((match) => {
    const start = match.index + 1;
    const end = code.indexOf(match[1] as string, start);
    return code.slice(Math.max(0, match.index - 40), end === -1 ? start + 40 : end + 1);
  });
}

async function documentOperations(): Promise<Record<string, string>> {
  const spec = parse(await readFile(new URL('../../../../docs/api/openapi.yaml', import.meta.url), 'utf8')) as {
    servers?: Array<{ url?: string }>;
    paths?: Record<string, Record<string, unknown>>;
  };
  const prefix = ((): string => {
    const url = spec.servers?.[0]?.url ?? '';
    const afterScheme = url.includes('://') ? url.slice(url.indexOf('://') + 3) : url;
    const slash = afterScheme.indexOf('/');
    return slash === -1 ? '' : afterScheme.slice(slash);
  })();
  expect(prefix, 'the document declares an absolute base path').toMatch(/^\/[A-Za-z0-9._~/-]+$/);

  const expected: Record<string, string> = {};
  for (const [path, entry] of Object.entries(spec.paths ?? {})) {
    for (const [method, raw] of Object.entries(entry)) {
      if (!HTTP_METHODS.has(method)) continue;
      const id = (raw as { operationId?: unknown }).operationId;
      expect(typeof id, `${method} ${path} has an operationId`).toBe('string');
      expected[id as string] = path === '/' ? `${prefix}/` : `${prefix}${path}`;
    }
  }
  return expected;
}

describe('api-paths.g.ts', () => {
  it('is current: the map equals the document, operation for operation', async () => {
    const expected = await documentOperations();
    expect(API_PATHS).toEqual(expected);
    // A count as well as an equality: `toEqual` on two empty objects would pass.
    expect(Object.keys(API_PATHS).length).toBeGreaterThan(40);
  });

  it('carries the version prefix and no query string in any template', () => {
    for (const [operation, template] of Object.entries(API_PATHS)) {
      expect(template, operation).toMatch(/^\/api\/v1(\/|$)/);
      expect(template, operation).not.toContain('?');
      expect(template, operation).not.toContain('//');
    }
  });

  it('substitutes and encodes path parameters', () => {
    const uploadId = '0194d3f2-8f1a-7c3e-9b6d-2a4f5c8e1a01';
    expect(apiPath('getUpload', { uploadId })).toBe(`/api/v1/uploads/${uploadId}`);
    expect(apiPath('uploadChunk', { uploadId, index: 3 })).toBe(`/api/v1/uploads/${uploadId}/chunks/3`);
    expect(apiPath('listTracks')).toBe('/api/v1/tracks');
    expect(apiPathFor('getTrack', { trackId: 'a b/c' })).toBe('/api/v1/tracks/a%20b%2Fc');
    expect(apiQuery({ ids: 'a,b', skip: undefined, empty: '' })).toBe('?ids=a%2Cb');
    expect(apiQuery({})).toBe('');
  });

  it('throws instead of building a path with a hole in it', () => {
    // The type system already refuses this call; the runtime check is what a JavaScript caller,
    // or a value that arrived as `undefined` from the queue file, runs into.
    expect(() => apiPathFor('uploadChunk', { uploadId: 'x' })).toThrow(/needs the path parameter index/);
    expect(() => apiPathFor('getTrack', { trackId: '' })).toThrow(/needs the path parameter trackId/);
  });

  it('resolves a renderer path back to its operation, verbatim', () => {
    expect(resolveApiPath('/api/v1/tracks?folder=%2Fmusic&sort=title')).toEqual({
      operation: 'listTracks',
      params: {},
      search: '?folder=%2Fmusic&sort=title',
    });
    const trackId = '0194d3f2-8f1a-7c3e-9b6d-2a4f5c8e1a02';
    const resolved = resolveApiPath(`/api/v1/tracks/${trackId}/cover`);
    expect(resolved).toEqual({ operation: 'getTrackCover', params: { trackId }, search: '' });
    // Round trip: whatever the renderer sent is what `apiPathFor` rebuilds.
    expect(apiPathFor(resolved?.operation as OperationId, resolved?.params ?? {})).toBe(
      `/api/v1/tracks/${trackId}/cover`,
    );
  });

  it('resolves a path that omits the server prefix, which is what the renderer sends', () => {
    // The renderer builds URLs relative to the API base (`/tracks?limit=100`), the document's
    // templates carry the prefix. Missing this direction made every library read answer
    // `not_found` from ipc.ts and left the window empty: the desktop E2E journeys caught it.
    expect(resolveApiPath('/tracks?limit=100&sort=title')).toEqual({
      operation: 'listTracks',
      params: {},
      search: '?limit=100&sort=title',
    });
    expect(resolveApiPath('/albums/a1')).toEqual({
      operation: 'getAlbum',
      params: { albumId: 'a1' },
      search: '',
    });
    // The prefixed spelling keeps working, and a path that is neither stays refused.
    expect(resolveApiPath('/api/v1/tracks')?.operation).toBe('listTracks');
    expect(resolveApiPath('/nope')).toBeNull();
  });

  it('refuses a path the document does not have', () => {
    for (const path of [
      '/api/v1/nope',
      '/api/v1/tracks/',
      '/track',
      'tracks',
      '/api/v1/uploads//chunks/0',
      '/api/v1/tracks/../albums',
    ]) {
      expect(resolveApiPath(path), path).toBeNull();
    }
  });
});

describe('api-client.ts', () => {
  it('contains no hand-written API path', async () => {
    const source = await readFile(new URL('./api-client.ts', import.meta.url), 'utf8');
    expect(source).toContain('apiPathFor');
    expect(findLeadingSlashLiterals(source)).toEqual([]);
  });

  it('would notice a hand-written API path (the scanner bites)', () => {
    const planted = [
      "const a = '/api/v1/tracks';",
      'const b = `/api/v1/uploads/${id}/complete`;',
      'const c = "/health";',
    ].join('\n');
    expect(findLeadingSlashLiterals(planted)).toHaveLength(3);
    // A path quoted in a comment is a comment, not a request (the header of `api-client.ts` spells
    // one out to say there is none).
    expect(findLeadingSlashLiterals('// /api/v1/tracks is built by apiPath\nconst d = 1;')).toHaveLength(0);
    expect(findLeadingSlashLiterals('/* /api/v1 */ const e = 1;')).toHaveLength(0);
    // A `//` inside a string does not open a comment, so the literal after it is still seen.
    expect(findLeadingSlashLiterals("const f = 'http://x'; const g = '/api/v1/tracks';")).toHaveLength(1);
  });
});
