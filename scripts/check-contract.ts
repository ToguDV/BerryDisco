import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { readFileSync } from 'node:fs';
import { parse } from 'yaml';
import openapiTS, { astToString } from 'openapi-typescript';

const root = new URL('../', import.meta.url);
const specPath = new URL('docs/api/openapi.yaml', root);
const typesPath = new URL('packages/contracts/src/generated/openapi.d.ts', root);
const apiDocPath = new URL('docs/api/API.md', root);

const problems: string[] = [];
const spec = parse(readFileSync(specPath, 'utf8')) as Record<string, unknown>;

if (spec.openapi !== '3.1.0') problems.push(`openapi must be 3.1.0, found ${String(spec.openapi)}`);

const paths = (spec.paths ?? {}) as Record<string, Record<string, unknown>>;
const operationIds = new Set<string>();
const methods = new Set(['get', 'put', 'post', 'delete', 'patch', 'head', 'options']);

for (const [path, operations] of Object.entries(paths)) {
  for (const [method, raw] of Object.entries(operations)) {
    if (!methods.has(method)) continue;
    const operation = raw as Record<string, unknown>;
    const id = operation.operationId;
    if (typeof id !== 'string' || !id) {
      problems.push(`${method.toUpperCase()} ${path} has no operationId`);
      continue;
    }
    if (operationIds.has(id)) problems.push(`duplicate operationId: ${id}`);
    operationIds.add(id);
  }
}

const schemas = (spec.components as { schemas?: Record<string, unknown> } | undefined)?.schemas ?? {};
function resolveRef(ref: unknown, where: string): void {
  if (typeof ref !== 'string' || !ref.startsWith('#/')) return;
  const parts = ref.slice(2).split('/');
  let cursor: unknown = spec;
  for (const part of parts) {
    if (typeof cursor !== 'object' || cursor === null || !(part in cursor)) {
      problems.push(`unresolved $ref ${ref} at ${where}`);
      return;
    }
    cursor = (cursor as Record<string, unknown>)[part];
  }
}

function walk(value: unknown, where: string): void {
  if (Array.isArray(value)) {
    value.forEach((item, index) => walk(item, `${where}[${index}]`));
    return;
  }
  if (typeof value !== 'object' || value === null) return;
  for (const [key, child] of Object.entries(value as Record<string, unknown>)) {
    if (key === '$ref') resolveRef(child, where);
    else walk(child, `${where}.${key}`);
  }
}
walk(spec, 'openapi');

const smartRule = (schemas as Record<string, { properties?: Record<string, { enum?: string[] }> }>).SmartRule;
const fields = smartRule?.properties?.field?.enum ?? [];
if (!fields.includes('metadataConfidence')) {
  problems.push('SmartRule.field must include metadataConfidence (Needs review collection)');
}
if (!fields.includes('durationMs') || !fields.includes('playCount')) {
  problems.push('SmartRule.field is missing documented fields');
}

// Every cursor-shaped example token (a base64url JSON object carrying `k` and `id`) must also
// carry the `q` query fingerprint `decodeCursor` requires; a `q`-less example is a documented
// request the shipped server rejects with `invalid_cursor` (TESTING.md §12.1, A6/A7).
const specText = readFileSync(specPath, 'utf8');
for (const [where, text] of [['docs/api/openapi.yaml', specText], ['docs/api/API.md', readFileSync(apiDocPath, 'utf8')]] as const) {
  for (const match of text.matchAll(/eyJ[A-Za-z0-9_-]{10,}/g)) {
    let parsed: unknown;
    try {
      parsed = JSON.parse(Buffer.from(match[0], 'base64url').toString('utf8'));
    } catch {
      continue;
    }
    if (typeof parsed !== 'object' || parsed === null || !('k' in parsed) || !('id' in parsed)) continue;
    const payload = parsed as Record<string, unknown>;
    if (typeof payload.q !== 'string' || !/^[0-9a-f]{16}$/.test(payload.q)) {
      problems.push(`${where}: cursor example ${match[0]} has no 16-hex q fingerprint (decodeCursor would reject it)`);
      continue;
    }
    // Cursor examples illustrate two documented queries: GET /tracks with its
    // defaults (string k; sort=title, all filters absent — tracks.ts) and
    // GET /search?q=aphex with the documented default limit=10, page=tracks
    // (numeric score k; search.ts fingerprintOf). q must equal the recomputed
    // queryFingerprint of the matching documented query.
    const fingerprintOf = (input: unknown): string =>
      createHash('sha256').update(JSON.stringify(input)).digest('hex').slice(0, 16);
    const expectedQ =
      typeof payload.k === 'number'
        ? fingerprintOf({ q: 'aphex', limit: 10, page: 'tracks' })
        : fingerprintOf({
            sort: 'title', albumId: null, artistId: null, albumArtistId: null,
            genreId: null, codec: null, metadataConfidence: null, year: null,
            fromYear: null, toYear: null, addedAfter: null, addedBefore: null, rules: null,
          });
    if (payload.q !== expectedQ) {
      problems.push(`${where}: cursor example ${match[0]} q=${payload.q} does not equal queryFingerprint of its documented query (${expectedQ})`);
    }
  }
}

const apiDoc = readFileSync(apiDocPath, 'utf8');
for (const id of operationIds) {
  if (!apiDoc.includes(`[\`${id}\`]`)) {
    problems.push(`docs/api/API.md endpoint table does not link operationId ${id}`);
  }
}

// The generated TypeScript types are an artefact: fail if the committed file
// no longer matches the contract.
const ast = await openapiTS(specPath);
const generated = astToString(ast);
const committed = await readFile(typesPath, 'utf8');
const committedBody = committed.slice(committed.indexOf('export interface paths'));
if (committedBody.trimEnd() !== generated.trimEnd()) {
  problems.push('packages/contracts/src/generated/openapi.d.ts is stale; run `pnpm contract:types`');
}

if (problems.length > 0) {
  console.error(`Contract check failed (${problems.length}):`);
  for (const problem of problems) console.error(`  - ${problem}`);
  process.exit(1);
}
console.log(
  `Contract check passed: ${Object.keys(paths).length} paths, ${operationIds.size} operations, ${Object.keys(schemas).length} schemas.`,
);
