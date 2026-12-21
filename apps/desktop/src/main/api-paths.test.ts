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
import { readFile, readdir } from 'node:fs/promises';
import { describe, expect, it } from 'vitest';
import { parse } from 'yaml';
import { API_PATHS, API_PREFIX, apiPath, apiPathFor, apiQuery, resolveApiPath, type OperationId } from './api-paths.g.js';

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

/** Index just past the closing quote of the string starting at `start`. */
function endOfString(code: string, start: number): number {
  const quote = code[start] as string;
  let cursor = start + 1;
  while (cursor < code.length) {
    const char = code[cursor] as string;
    if (char === '\\') {
      cursor += 2;
      continue;
    }
    if (char === quote) return cursor + 1;
    cursor += 1;
  }
  return cursor;
}

/**
 * `code` with every string or template literal's body blanked out, quotes kept and length
 * preserved, so an identifier scan cannot match a call spelled inside a message or a path.
 */
function maskStrings(code: string): string {
  let out = '';
  let index = 0;
  while (index < code.length) {
    const char = code[index] as string;
    if (char === "'" || char === '"' || char === '`') {
      const end = endOfString(code, index);
      const closed = end > index + 1 && code[end - 1] === char;
      const closing = closed ? char : '';
      out += char + ' '.repeat(Math.max(0, end - index - 1 - closing.length)) + closing;
      index = end;
      continue;
    }
    out += char;
    index += 1;
  }
  return out;
}

/** The index of the `>` matching the `<` at `start`, skipping strings. */
function matchingAngle(code: string, start: number): number {
  let depth = 0;
  let cursor = start;
  while (cursor < code.length) {
    const char = code[cursor] as string;
    if (char === "'" || char === '"' || char === '`') {
      cursor = endOfString(code, cursor);
      continue;
    }
    if (char === '<') depth += 1;
    else if (char === '>') {
      depth -= 1;
      if (depth === 0) return cursor;
    }
    cursor += 1;
  }
  return cursor;
}

interface CallArguments {
  args: string[];
  end: number;
}

/** The top-level comma-separated arguments of the call whose `(` is at `openParen`. */
function readCallArguments(code: string, openParen: number): CallArguments {
  const args: string[] = [];
  let depth = 0;
  let cursor = openParen;
  let start = openParen + 1;
  while (cursor < code.length) {
    const char = code[cursor] as string;
    if (char === "'" || char === '"' || char === '`') {
      cursor = endOfString(code, cursor);
      continue;
    }
    if (char === '(' || char === '[' || char === '{') depth += 1;
    else if (char === ')' || char === ']' || char === '}') {
      depth -= 1;
      if (depth === 0 && char === ')') {
        args.push(code.slice(start, cursor));
        return { args, end: cursor + 1 };
      }
    } else if (char === ',' && depth === 1) {
      args.push(code.slice(start, cursor));
      start = cursor + 1;
    }
    cursor += 1;
  }
  return { args, end: cursor };
}

/** A single string/template literal argument's inner text, or `null` for any other expression. */
function stringLiteral(value: string): string | null {
  const trimmed = value.trim();
  const quote = trimmed[0];
  if (quote !== "'" && quote !== '"' && quote !== '`') return null;
  const end = endOfString(trimmed, 0);
  if (end !== trimmed.length || trimmed.length < 2 || trimmed[end - 1] !== quote) return null;
  return trimmed.slice(1, -1);
}

/**
 * A renderer path literal as a **shape**: the query string dropped, every `${…}` immediately after
 * a `/` replaced by `{}`, and a trailing dynamic expression (the appended `queryString(...)`)
 * dropped. That makes `/tracks/${trackId}` and the document's `/api/v1/tracks/{trackId}` comparable
 * by shape rather than by parameter name or spelling.
 */
function pathShape(literal: string): string | null {
  if (!literal.startsWith('/')) return null;
  let out = '';
  let index = 0;
  while (index < literal.length) {
    const char = literal[index] as string;
    if (char === '?') break;
    if (char === '$' && literal[index + 1] === '{') {
      let depth = 0;
      let cursor = index + 1;
      while (cursor < literal.length) {
        const inner = literal[cursor] as string;
        if (inner === "'" || inner === '"' || inner === '`') {
          cursor = endOfString(literal, cursor);
          continue;
        }
        if (inner === '{') depth += 1;
        else if (inner === '}') {
          depth -= 1;
          if (depth === 0) {
            cursor += 1;
            break;
          }
        }
        cursor += 1;
      }
      if (out.endsWith('/')) out += '{}';
      else break;
      index = cursor;
      continue;
    }
    out += char;
    index += 1;
  }
  return out;
}

/** The route-table shapes, both as generated (server prefix included) and prefix-less. */
function apiPathShapes(): Set<string> {
  const shapes = new Set<string>();
  for (const template of Object.values(API_PATHS)) {
    const shape = template.replace(/\{[^}]+\}/g, '{}');
    shapes.add(shape);
    if (shape.startsWith(`${API_PREFIX}/`)) shapes.add(shape.slice(API_PREFIX.length));
    else if (shape === API_PREFIX) shapes.add('/');
  }
  return shapes;
}

/** Every tree file under the renderer's `src`, tests excluded. */
async function rendererSources(): Promise<Array<{ file: string; source: string }>> {
  const out: Array<{ file: string; source: string }> = [];
  const walk = async (dir: URL, prefix: string): Promise<void> => {
    const entries = await readdir(dir, { withFileTypes: true });
    for (const entry of entries.sort((left, right) => left.name.localeCompare(right.name))) {
      if (entry.isDirectory()) {
        await walk(new URL(`${entry.name}/`, dir), `${prefix}${entry.name}/`);
      } else if (/\.tsx?$/.test(entry.name) && !/\.test\./.test(entry.name)) {
        out.push({
          file: `${prefix}${entry.name}`,
          source: await readFile(new URL(entry.name, dir), 'utf8'),
        });
      }
    }
  };
  await walk(new URL('../renderer/src/', import.meta.url), '');
  return out;
}

/** The path shapes of every leading-slash string/template literal in `source` (comments stripped). */
function leadingSlashLiteralShapes(source: string): string[] {
  const code = codeOnly(source);
  const shapes: string[] = [];
  for (const match of code.matchAll(/(['"`])\/(?![/\\*])/g)) {
    const start = match.index;
    const end = endOfString(code, start);
    if (end <= start + 1) continue;
    const literal = code.slice(start + 1, end - 1);
    const shape = pathShape(literal);
    if (shape !== null) shapes.push(shape);
  }
  return shapes;
}

/**
 * The path shapes passed directly to the renderer's `get`/`request` helpers (`lib/api.ts`):
 * `get(path)` takes it first, `request(method, path, …)` second. Dynamic expressions (a helper
 * call, a variable) are skipped here and covered by the all-literal sweep instead.
 */
function directCallPathShapes(source: string): string[] {
  const code = codeOnly(source);
  const masked = maskStrings(code);
  const shapes: string[] = [];
  for (const match of masked.matchAll(/(^|[^A-Za-z0-9_$.])(get|request)\b/g)) {
    const name = match[2] as string;
    let cursor = match.index + (match[1] as string).length + name.length;
    while (cursor < code.length && /\s/.test(code[cursor] as string)) cursor += 1;
    if (code[cursor] === '<') {
      cursor = matchingAngle(code, cursor) + 1;
      while (cursor < code.length && /\s/.test(code[cursor] as string)) cursor += 1;
    }
    if (code[cursor] !== '(') continue;
    const { args } = readCallArguments(code, cursor);
    const pathArgument = name === 'get' ? args[0] : args[1];
    if (pathArgument === undefined) continue;
    const literal = stringLiteral(pathArgument);
    if (literal === null) continue;
    const shape = pathShape(literal);
    if (shape !== null) shapes.push(shape);
  }
  return shapes;
}

/** The UI route shapes the renderer's router owns (`App.tsx`'s `<Route path>`), `:param` → `{}`. */
async function uiRouteShapes(): Promise<Set<string>> {
  const source = await readFile(new URL('../renderer/src/App.tsx', import.meta.url), 'utf8');
  const shapes = new Set<string>();
  for (const match of codeOnly(source).matchAll(/<Route\s+path="([^"]+)"/g)) {
    const route = match[1] as string;
    shapes.add(route);
    shapes.add(route.replace(/:[A-Za-z0-9_]+/g, '{}'));
  }
  return shapes;
}

describe('renderer API paths (ARCH-A3)', () => {
  it('resolves every path literal passed to the renderer API helpers against API_PATHS', async () => {
    const shapes = apiPathShapes();
    expect(shapes.size).toBeGreaterThan(40);
    const sources = await rendererSources();
    expect(sources.length).toBeGreaterThan(20);
    let callSites = 0;
    const unresolved: string[] = [];
    for (const { file, source } of sources) {
      for (const shape of directCallPathShapes(source)) {
        callSites += 1;
        if (!shapes.has(shape)) unresolved.push(`${file}: ${shape}`);
      }
    }
    // 44 literal call sites on 2026-12-20; the floor keeps a broken or empty scan from passing.
    expect(callSites).toBeGreaterThanOrEqual(28);
    expect(unresolved).toEqual([]);
  });

  it('leaves no renderer path literal outside the UI router unresolved against API_PATHS', async () => {
    const shapes = apiPathShapes();
    const uiShapes = await uiRouteShapes();
    expect(uiShapes.size).toBeGreaterThan(10);
    const sources = await rendererSources();
    let checked = 0;
    const unresolved: string[] = [];
    for (const { file, source } of sources) {
      for (const shape of leadingSlashLiteralShapes(source)) {
        if (uiShapes.has(shape)) continue;
        checked += 1;
        if (!shapes.has(shape)) unresolved.push(`${file}: ${shape}`);
      }
    }
    // Covers the indirect sites too: `radioPath()` and the two recommendation `path` props.
    // 25 non-router literal sites on 2026-12-20; the floor keeps an empty scan from passing.
    expect(checked).toBeGreaterThanOrEqual(25);
    expect(unresolved).toEqual([]);
  });

  it('would notice a drifted renderer path (the scanner bites)', async () => {
    const shapes = apiPathShapes();
    expect(directCallPathShapes('get<Track>(`/tracks/${trackId}`)')).toEqual(['/tracks/{}']);
    expect(directCallPathShapes("request('PATCH', `/playlists/${playlistId}/items`, body)")).toEqual([
      '/playlists/{}/items',
    ]);
    // Multi-line arguments and a nested generic type are read whole.
    expect(
      directCallPathShapes(
        "await request<Schema['Result']>(\n  'POST',\n  '/tracks/delete',\n  body,\n)",
      ),
    ).toEqual(['/tracks/delete']);
    // A query string and the appended `queryString(...)` suffix are dropped; the path remains.
    expect(pathShape('/tracks${queryString({ limit: 1 })}')).toBe('/tracks');
    expect(pathShape('/server/stats/tracks?limit=50')).toBe('/server/stats/tracks');
    expect(leadingSlashLiteralShapes("const route = '/needs-review';\nconst api = '/tracks/gone';")).toEqual([
      '/needs-review',
      '/tracks/gone',
    ]);
    // A drifted literal is not among the generated shapes: the guard would report it.
    expect(shapes.has('/tracks/{}')).toBe(true);
    expect(shapes.has(pathShape('/tracks/${id}/gone') as string)).toBe(false);
    // The recommendation `path` props are API paths, not UI routes, so the sweep must not skip them.
    const uiShapes = await uiRouteShapes();
    expect(uiShapes.has('/recommendations/forgotten')).toBe(false);
    expect(shapes.has(pathShape('/recommendations/forgotten') as string)).toBe(true);
    // Text inside a string is not mistaken for a call.
    expect(directCallPathShapes("const message = \"get('/tracks/gone')\";")).toEqual([]);
  });

  it('keeps TESTING.md and ARCHITECTURE.md honest about hand-written renderer paths', async () => {
    const testing = await readFile(new URL('../../../../docs/qa/TESTING.md', import.meta.url), 'utf8');
    const architecture = await readFile(new URL('../../../../docs/ARCHITECTURE.md', import.meta.url), 'utf8');
    const sources = await rendererSources();
    const literalSites = sources.reduce(
      (sum, { source }) => sum + directCallPathShapes(source).length,
      0,
    );
    // The renderer does hand-write API paths; the guard is that each resolves, not that none exists.
    expect(literalSites).toBeGreaterThan(0);
    const row = testing.split('\n').find((line) => line.includes('main/api-paths.test.ts'));
    expect(row).toBeDefined();
    expect(row).not.toContain('no hand-written URL is left');
    expect(row).toContain('renderer');
    const d3 = architecture.split('\n').find((line) => line.startsWith('| D3 |'));
    expect(d3).toBeDefined();
    expect(d3).not.toContain('the route table it calls');
    expect(d3).toContain('route table');
    expect(d3).toContain('renderer');
  });
});
