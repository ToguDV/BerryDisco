import { readFile, writeFile } from 'node:fs/promises';
import openapiTS, { astToString } from 'openapi-typescript';
import { parse } from 'yaml';

const specPath = new URL('../docs/api/openapi.yaml', import.meta.url);

/**
 * Three consumers, one document (ADR-0014):
 *  - `packages/contracts` for the API, worker and Electron renderer;
 *  - `apps/mobile/src/api/schema.g.ts` for the React Native client, which is installed outside
 *    the pnpm workspace and therefore cannot import the contracts package;
 *  - `apps/desktop/src/main/api-paths.g.ts` for the Electron main process, which needs the route
 *    table as a value (operationId → path template), not only as types: its `ApiClient` has no
 *    URL literals, so a path that is not in the document is a type error (`api-paths.test.ts`).
 * All three are generated from the same run, committed, and diffed by `pnpm verify`.
 */
const typesOutputs = [
  new URL('../packages/contracts/src/generated/openapi.d.ts', import.meta.url),
  new URL('../apps/mobile/src/api/schema.g.ts', import.meta.url),
];
const pathsOutput = new URL('../apps/desktop/src/main/api-paths.g.ts', import.meta.url);

const HEADER = `/**
 * AUTO-GENERATED from docs/api/openapi.yaml. Do not edit by hand.
 * Regenerate with: pnpm contract:types
 */

`;

const HTTP_METHODS = new Set(['get', 'put', 'post', 'delete', 'patch', 'head', 'options']);

interface Operation {
  id: string;
  method: string;
  /** `path` from the document, joined with the document's server prefix (`/api/v1`). */
  template: string;
}

/**
 * The documented base path, taken from the document's own `servers` block rather than from a
 * constant in this script: a version bump must be one edit in one file. Both servers must agree
 * on the path (they differ only in scheme and host), otherwise the generated templates would
 * depend on which one the reader looked at first.
 */
function serverPrefix(spec: Record<string, unknown>): string {
  const servers = (spec.servers ?? []) as Array<{ url?: unknown }>;
  const pathnames = new Set<string>();
  for (const server of servers) {
    const url = typeof server.url === 'string' ? server.url : '';
    const afterScheme = url.includes('://') ? url.slice(url.indexOf('://') + 3) : url;
    const slash = afterScheme.indexOf('/');
    pathnames.add(slash === -1 ? '' : afterScheme.slice(slash));
  }
  if (pathnames.size !== 1) {
    throw new Error(`servers must agree on one base path, found: ${[...pathnames].join(', ') || '(none)'}`);
  }
  const prefix = [...pathnames][0] as string;
  if (prefix === '' || !/^\/[A-Za-z0-9._~/-]*$/.test(prefix)) {
    throw new Error(`servers must carry an absolute base path, found ${JSON.stringify(prefix)}`);
  }
  return prefix;
}

function operationsOf(spec: Record<string, unknown>, prefix: string): Operation[] {
  const paths = (spec.paths ?? {}) as Record<string, Record<string, unknown>>;
  const operations: Operation[] = [];
  const seen = new Set<string>();
  for (const [path, entry] of Object.entries(paths)) {
    for (const [method, raw] of Object.entries(entry)) {
      if (!HTTP_METHODS.has(method)) continue;
      const id = (raw as Record<string, unknown>).operationId;
      if (typeof id !== 'string' || !/^[A-Za-z_$][A-Za-z0-9_$]*$/.test(id)) {
        throw new Error(`${method.toUpperCase()} ${path} has no operationId usable as an object key: ${String(id)}`);
      }
      if (seen.has(id)) throw new Error(`duplicate operationId ${id}`);
      seen.add(id);
      const template = path === '/' ? `${prefix}/` : `${prefix}${path}`;
      operations.push({ id, method: method.toUpperCase(), template });
    }
  }
  // Alphabetical, so reordering the document does not rewrite the generated file.
  return operations.sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
}

function renderPathsModule(operations: Operation[], prefix: string): string {
  const entries = operations.map((operation) => `  ${operation.id}: '${operation.template}',`).join('\n');
  return `${HEADER}/** The server prefix from the document's \`servers\` block; every template below starts with it. */
export const API_PREFIX = '${prefix}';

/** Every \`operationId\` in \`docs/api/openapi.yaml\`, mapped to its path template, server prefix included. */
export const API_PATHS = {
${entries}
} as const;

export type OperationId = keyof typeof API_PATHS;
export type ApiPathTemplate<Id extends OperationId> = (typeof API_PATHS)[Id];

/** The \`{name}\` placeholders of a template, as a union of names. */
export type PathParamNames<T extends string> = T extends \`\${string}{\${infer Name}}\${infer Rest}\`
  ? Name | PathParamNames<Rest>
  : never;

export type PathParamsFor<Id extends OperationId> = {
  [Name in PathParamNames<ApiPathTemplate<Id>>]: string | number;
};

/** \`true\` when calling \`apiPath\` for this operation requires a \`params\` argument. */
export type NeedsPathParams<Id extends OperationId> = [PathParamNames<ApiPathTemplate<Id>>] extends [never] ? false : true;

/** The trailing arguments \`apiPath\` takes: none, or exactly one \`params\` object. */
export type PathArgs<Id extends OperationId> = NeedsPathParams<Id> extends true
  ? [params: PathParamsFor<Id>]
  : [];

/**
 * The URL for a documented operation, with \`{param}\` substituted and encoded.
 *
 * This is the only place a BerryDisco API URL is built, so a route the document does not have
 * cannot be requested: the operation id is a union of the generated keys, and a missing path
 * parameter throws instead of producing \`/uploads//chunks/0\`.
 */
export function apiPath<Id extends OperationId>(operation: Id, ...args: PathArgs<Id>): string {
  return apiPathFor(operation, (args as [Record<string, string | number>?])[0] ?? {});
}

/**
 * \`apiPath\` for a caller that knows the operation only as a runtime value (the renderer's path,
 * matched by \`resolveApiPath\`). Still refuses anything that is not a documented operation id.
 */
export function apiPathFor(operation: OperationId, params: Record<string, string | number> = {}): string {
  const template: string = API_PATHS[operation];
  const path = template.replace(/\\{([^}]+)\\}/g, (_match, name: string) => {
    const value = params[name];
    if (value === undefined || value === null || value === '') {
      throw new TypeError(\`\${operation} needs the path parameter \${name}\`);
    }
    return encodeURIComponent(String(value));
  });
  if (path.includes('{')) throw new TypeError(\`\${operation} left a path parameter unsubstituted\`);
  return path;
}

export type QueryValues = Record<string, string | number | boolean | null | undefined>;

/** \`?a=1&b=2\`, encoded, or the empty string. Query encoding lives here for the same reason. */
export function apiQuery(values: QueryValues): string {
  const search = new URLSearchParams();
  for (const [key, value] of Object.entries(values)) {
    if (value === undefined || value === null || value === '') continue;
    search.set(key, String(value));
  }
  const encoded = search.toString();
  return encoded ? \`?\${encoded}\` : '';
}

export interface ResolvedApiPath {
  operation: OperationId;
  params: Record<string, string>;
  /** The query string as received, \`?\` included, or the empty string. */
  search: string;
}

const SEGMENTS: ReadonlyArray<{ operation: OperationId; segments: string[] }> = (
  Object.keys(API_PATHS) as OperationId[]
).map((operation) => ({ operation, segments: API_PATHS[operation].split('/') }));

function matchSegments(parts: string[]): { operation: OperationId; params: Record<string, string> } | null {
  for (const { operation, segments } of SEGMENTS) {
    if (segments.length !== parts.length) continue;
    const params: Record<string, string> = {};
    let matches = true;
    for (let index = 0; index < segments.length; index += 1) {
      const template = segments[index] as string;
      const actual = parts[index] as string;
      if (template.startsWith('{') && template.endsWith('}')) {
        if (actual === '') {
          matches = false;
          break;
        }
        try {
          params[template.slice(1, -1)] = decodeURIComponent(actual);
        } catch {
          matches = false;
          break;
        }
        continue;
      }
      if (template !== actual) {
        matches = false;
        break;
      }
    }
    if (matches) return { operation, params };
  }
  return null;
}

/**
 * The reverse direction, for the one caller that receives a path as a string (the renderer's
 * \`api.request\` over IPC): matches a concrete path against the templates and returns the
 * operation plus its decoded parameters, or \`null\` when the document has no such route.
 *
 * Both spellings are accepted, because the renderer builds its URLs relative to the API base
 * (\`/tracks?limit=100\`) while the document's templates carry the server prefix
 * (\`\`\${API_PREFIX}/tracks\`\`). Only the first form was matched at first, so every library read came
 * back \`not_found\` from \`ipc.ts\` and the window stayed empty and "offline" — the desktop E2E
 * journeys caught it, and \`api-paths.test.ts\` now pins both spellings.
 */
export function resolveApiPath(path: string): ResolvedApiPath | null {
  if (!path.startsWith('/')) return null;
  const queryStart = path.indexOf('?');
  const pathname = queryStart === -1 ? path : path.slice(0, queryStart);
  const search = queryStart === -1 ? '' : path.slice(queryStart);

  const direct = matchSegments(pathname.split('/'));
  if (direct) return { ...direct, search };

  const withPrefix = API_PREFIX + (pathname === '/' ? '' : pathname);
  const prefixed = withPrefix === pathname ? null : matchSegments(withPrefix.split('/'));
  return prefixed ? { ...prefixed, search } : null;
}
`;
}

const source = await readFile(specPath, 'utf8');
const spec = parse(source) as Record<string, unknown>;
const prefix = serverPrefix(spec);
const operations = operationsOf(spec, prefix);

const ast = await openapiTS(specPath);
const body = astToString(ast);

for (const output of typesOutputs) {
  await writeFile(output, HEADER + body, 'utf8');
  console.log(`Wrote ${output.pathname}`);
}

await writeFile(pathsOutput, renderPathsModule(operations, prefix), 'utf8');
console.log(`Wrote ${pathsOutput.pathname} (${operations.length} operations, prefix ${prefix})`);
