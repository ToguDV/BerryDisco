/**
 * Docs truth for the rate-limit, readiness-auth and log-retention claims (2026-12-20 audit:
 * DOC-B3, DOC-A2, DOC-A3).
 *
 * The 2026-12-20 audit found three contradictions between the documents and the code:
 *
 *   DOC-B3  `GET /library/organise/plan` (30/min), `POST /library/organise/apply` (6/min),
 *           `GET /search` (120/min), `POST /imports` (60/h) and `POST /tracks/delete` (60/min)
 *           were enforced by `consume()` and listed in neither API §11, SECURITY §5.3 nor
 *           (some of them) the security test list, so deleting the `consume()` call passed
 *           `pnpm test`.
 *   DOC-A2  SECURITY invariant 1 and the API §11 / SECURITY §5.3 rate-limit tables called
 *           `GET /health/ready` unauthenticated and per-IP; the router requires a Bearer token
 *           and charges a per-account bucket (`ready:${userId}`), which the contract states.
 *   DOC-A3  SECURITY §10 promised a 14-day log retention "log rotation", `.env.example`
 *           shipped `LOG_RETENTION_DAYS=14`, and nothing read the variable; the shipped
 *           rotation is a size bound (`max-size: 10m`, `max-file: 3`) and `.env.example`
 *           carried a second dead key (`FFPROBE_PATH`).
 *
 * These assertions read files only — no Postgres, no network. Each one fails on the class of
 * mistake (an undocumented bucket, a table that drifted from the other, a dead `.env` key),
 * not on one exact sentence.
 */
import { readFileSync, readdirSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

const root = resolve(fileURLToPath(new URL('../', import.meta.url)));
const read = (relative: string): string => readFileSync(join(root, relative), 'utf8');

/** The body of one Markdown section: from the heading to the next heading of the same or higher level. */
function section(markdown: string, heading: RegExp, next: RegExp): string {
  const match = heading.exec(markdown);
  if (!match) return '';
  const rest = markdown.slice(match.index + match[0].length);
  const end = next.exec(rest);
  return end ? rest.slice(0, end.index) : rest;
}

function files(dir: string, out: string[] = []): string[] {
  for (const entry of readdirSync(join(root, dir), { withFileTypes: true })) {
    const rel = `${dir}/${entry.name}`;
    if (entry.isDirectory()) {
      if (['node_modules', 'dist', 'build'].includes(entry.name)) continue;
      files(rel, out);
    } else {
      out.push(rel);
    }
  }
  return out;
}

/* --------------------------------------------------------------------------------------------
 * DOC-B3 / DOC-A2: the two rate-limit tables and the buckets the routes enforce
 * ------------------------------------------------------------------------------------------ */

interface LimitRow {
  surface: string;
  limit: string;
  window: string;
  basis: string;
}

function normalizeSurface(value: string): string {
  return value.replace(/`/g, '').replace(/\s+/g, ' ').trim();
}

function normalizeText(value: string): string {
  return value.replace(/[`*]/g, '').replace(/\s+/g, ' ').trim().toLowerCase();
}

/** Canonical basis vocabulary the two tables share once Markdown emphasis is stripped. */
const BASIS_SYNONYMS: Record<string, string> = {
  ip: 'client ip',
  'client ip': 'client ip',
  'ip + account': 'ip + account',
  'client ip and hmac(email)': 'ip + account',
};

function normalizeBasis(value: string): string {
  const text = normalizeText(value);
  return BASIS_SYNONYMS[text] ?? text;
}

/** Parse the pipe table of a section; `columns` is the cell count the header declares. */
function parseLimitTable(body: string, columns: number): LimitRow[] {
  const rows: LimitRow[] = [];
  for (const line of body.split('\n')) {
    if (!line.startsWith('|')) continue;
    const cells = line
      .split('|')
      .slice(1, -1)
      .map((cell) => cell.trim());
    if (cells.length !== columns) continue;
    if (/^-+$/.test(cells[0]!.replace(/[: ]/g, ''))) continue;
    if (cells[0] === 'Scope' || cells[0] === 'Surface') continue;
    rows.push({ surface: cells[0]!, limit: cells[1]!, window: cells[2]!, basis: cells[3]! });
  }
  return rows;
}

const apiMarkdown = read('docs/api/API.md');
const securityMarkdown = read('docs/SECURITY.md');

const apiSection = section(apiMarkdown, /^## 11\. Rate limits$/m, /\n## /);
const securitySection = section(
  securityMarkdown,
  /^### 5\.3 Rate limits and lockout$/m,
  /\n#{2,3} /,
);

const apiRows = parseLimitTable(apiSection, 4);
const securityRows = parseLimitTable(securitySection, 5);

/** Surfaces SECURITY §5.3 documents that are deliberately outside the JSON contract. */
const OUTSIDE_CONTRACT = /^GET \/metrics/;

/* --- DOC-B3: what the routes actually enforce ------------------------------------------- */

const ROUTE_FILES = files('apps/api/src/routes').filter((file) => file.endsWith('.ts'));

/** `const NAME = 3_600;` numeric constants the `consume()` calls are written in terms of. */
const NUMBER_CONSTANTS = new Map<string, number>();
for (const text of ROUTE_FILES.map(read)) {
  for (const match of text.matchAll(/\bconst ([A-Z][A-Z0-9_]*)\s*=\s*([\d_]+)\s*;/g)) {
    NUMBER_CONSTANTS.set(match[1]!, Number(match[2]!.replace(/_/g, '')));
  }
}

function numeric(expression: string, file: string): number {
  const trimmed = expression.trim();
  if (/^[\d_]+$/.test(trimmed)) return Number(trimmed.replace(/_/g, ''));
  const named = NUMBER_CONSTANTS.get(trimmed);
  if (named !== undefined) return named;
  throw new Error(`cannot resolve consume() argument "${trimmed}" in ${file}`);
}

interface ConsumeCall {
  file: string;
  keyExpression: string;
  keys: string[];
  limit: number;
  window: number;
}

/** Split the argument list of one `consume(` call at top-level commas. */
function splitArguments(source: string): string[] {
  const args: string[] = [];
  let depth = 0;
  let start = 0;
  for (let index = 0; index < source.length; index += 1) {
    const char = source[index]!;
    if (char === '(' || char === '[' || char === '{') depth += 1;
    else if (char === ')' || char === ']' || char === '}') depth -= 1;
    else if (char === ',' && depth === 0) {
      args.push(source.slice(start, index));
      start = index + 1;
    }
  }
  args.push(source.slice(start));
  // A call formatted across lines carries a trailing comma before the closing paren.
  return args.map((arg) => arg.trim()).filter((arg) => arg.length > 0);
}

function consumeCalls(): ConsumeCall[] {
  const calls: ConsumeCall[] = [];
  for (const file of ROUTE_FILES) {
    const text = read(file);
    for (const match of text.matchAll(/\bconsume\(/g)) {
      let depth = 0;
      let end = -1;
      for (let index = match.index + match[0].length - 1; index < text.length; index += 1) {
        const char = text[index]!;
        if (char === '(') depth += 1;
        else if (char === ')') {
          depth -= 1;
          if (depth === 0) {
            end = index;
            break;
          }
        }
      }
      if (end === -1) throw new Error(`unbalanced consume( in ${file}`);
      const inner = text.slice(match.index + match[0].length, end);
      const args = splitArguments(inner);
      if (args.length !== 4) throw new Error(`consume() with ${args.length} arguments in ${file}`);
      const keyExpression = args[1]!;
      const keys = [...keyExpression.matchAll(/`([^`]+)`/g)].map((literal) =>
        literal[1]!.replace(/\$\{[\s\S]*$/, '').replace(/:$/, ''),
      );
      calls.push({
        file,
        keyExpression,
        keys,
        limit: numeric(args[2]!, file),
        window: numeric(args[3]!, file),
      });
    }
  }
  return calls;
}

/**
 * The consume-key prefix (`organise:apply`, `tracks:delete`, …) to the table row that
 * documents it. A call site whose key is missing here fails the suite: adding a bucket
 * means adding a row to API §11, SECURITY §5.3 and a case to the security test list
 * (AGENTS.md §3, "Auth, tokens, rate limits").
 */
const BUCKET_ROWS: Record<string, { surface: string; basis: string }> = {
  'login-ip': { surface: '`POST /auth/login` (burst)', basis: 'client ip' },
  'refresh-family': { surface: '`POST /auth/refresh`', basis: 'token family' },
  // The unmatched-token fallback documented in the §5.3 paragraph below the table: it spends
  // the same 60/h budget on a per-IP bucket when no token family can be resolved.
  'refresh-unknown': { surface: '`POST /auth/refresh`', basis: 'token family' },
  'metrics-fail': { surface: '`GET /metrics` (failed token)', basis: 'client ip' },
  metrics: { surface: '`GET /metrics` (scrape)', basis: 'client ip' },
  organise: { surface: '`GET /library/organise/plan`', basis: 'account' },
  'organise:apply': { surface: '`POST /library/organise/apply`', basis: 'account' },
  enrich: {
    surface:
      '`POST /artists/{artistId}/enrich`, `POST /albums/{albumId}/enrich`, `POST /tracks/{trackId}/enrich`',
    basis: 'account',
  },
  lyrics: { surface: '`POST /tracks/{trackId}/lyrics/refresh`', basis: 'account' },
  playback: { surface: '`POST /playback/events`', basis: 'device' },
  search: { surface: '`GET /search`', basis: 'account' },
  'soulseek-search': { surface: '`POST /soulseek/searches`', basis: 'account' },
  'soulseek-download': { surface: '`POST /soulseek/downloads`', basis: 'account' },
  health: { surface: '`GET /health`', basis: 'client ip' },
  ready: { surface: '`GET /health/ready`', basis: 'account' },
  stream: { surface: 'Stream, download, cover, artist image', basis: 'account' },
  cover: { surface: 'Stream, download, cover, artist image', basis: 'account' },
  tracks: { surface: 'Authenticated JSON reads', basis: 'account' },
  'tracks:delete': { surface: '`POST /tracks/delete`', basis: 'account' },
  uploads: { surface: '`POST /uploads`', basis: 'account' },
  chunks: { surface: 'Chunk `PUT`', basis: 'upload session' },
  'import-poll': { surface: '`GET /imports/{id}`', basis: 'import job' },
  'import-polls': { surface: '`GET /imports?ids=`', basis: 'account' },
  imports: { surface: '`POST /imports`', basis: 'account' },
};

/** The basis a bucket key names in the code, when the key expression says it outright. */
function basisFromKeyExpression(expression: string): string | null {
  if (/clientIp\(/.test(expression)) return 'client ip';
  if (/userId/.test(expression)) return 'account';
  if (/deviceId/.test(expression)) return 'device';
  if (/familyId/.test(expression)) return 'token family';
  return null;
}

function windowLabel(seconds: number): string {
  if (seconds === 60) return '1 min';
  if (seconds === 3600) return '1 h';
  return `${seconds} s`;
}

describe('docs truth: rate limits (DOC-B3, DOC-A2)', () => {
  it('parses both rate-limit tables', () => {
    expect(apiRows.length).toBeGreaterThan(10);
    expect(securityRows.length).toBeGreaterThan(10);
    expect(apiSection).toContain('| Scope | Limit | Window | Basis |');
    expect(securitySection).toContain('| Surface | Limit | Window | Basis |');
  });

  it('API §11 and SECURITY §5.3 agree on every row: limit, window and basis', () => {
    const problems: string[] = [];
    const securityBySurface = new Map(
      securityRows.map((row) => [normalizeSurface(row.surface), row]),
    );
    const apiSurfaces = new Set<string>();
    for (const row of apiRows) {
      const surface = normalizeSurface(row.surface);
      apiSurfaces.add(surface);
      const other = securityBySurface.get(surface);
      if (!other) {
        problems.push(`API §11 has "${surface}" and SECURITY §5.3 does not`);
        continue;
      }
      if (normalizeText(row.limit) !== normalizeText(other.limit)) {
        problems.push(
          `"${surface}": limit ${row.limit} (API) vs ${other.limit} (SECURITY §5.3)`,
        );
      }
      if (normalizeText(row.window) !== normalizeText(other.window)) {
        problems.push(
          `"${surface}": window ${row.window} (API) vs ${other.window} (SECURITY §5.3)`,
        );
      }
      if (normalizeBasis(row.basis) !== normalizeBasis(other.basis)) {
        problems.push(
          `"${surface}": basis ${row.basis} (API) vs ${other.basis} (SECURITY §5.3)`,
        );
      }
    }
    for (const row of securityRows) {
      const surface = normalizeSurface(row.surface);
      if (apiSurfaces.has(surface)) continue;
      if (OUTSIDE_CONTRACT.test(surface)) continue;
      problems.push(`SECURITY §5.3 has "${surface}" and API §11 does not`);
    }
    expect(problems).toEqual([]);
  });

  it('documents every bucket the routes consume(), with the limit, window and basis they charge', () => {
    const calls = consumeCalls();
    expect(calls.length).toBeGreaterThanOrEqual(19);
    const problems: string[] = [];
    const apiBySurface = new Map(apiRows.map((row) => [normalizeSurface(row.surface), row]));
    const securityBySurface = new Map(
      securityRows.map((row) => [normalizeSurface(row.surface), row]),
    );

    let checked = 0;
    for (const call of calls) {
      const declaredBasis =
        call.keys.length === 1 ? basisFromKeyExpression(call.keyExpression) : null;
      for (const key of call.keys) {
        const mapping = BUCKET_ROWS[key];
        if (!mapping) {
          problems.push(`${call.file}: consume key "${key}" has no documented row`);
          continue;
        }
        const basis = declaredBasis ?? mapping.basis;
        const surface = normalizeSurface(mapping.surface);
        for (const [label, table] of [
          ['API §11', apiBySurface],
          ['SECURITY §5.3', securityBySurface],
        ] as const) {
          // `/metrics` is outside the JSON contract (API.md §13) and lives only in SECURITY §5.3.
          if (label === 'API §11' && OUTSIDE_CONTRACT.test(surface)) continue;
          const row = table.get(surface);
          if (!row) {
            problems.push(`${call.file}: "${key}" is not in ${label} ("${surface}")`);
            continue;
          }
          const documentedLimit = Number(/(\d[\d_]*)/.exec(row.limit)?.[1]?.replace(/_/g, ''));
          if (documentedLimit !== call.limit) {
            problems.push(
              `${label} "${surface}": documents ${row.limit}, ${call.file} charges ${call.limit}`,
            );
          }
          if (normalizeText(row.window) !== windowLabel(call.window)) {
            problems.push(
              `${label} "${surface}": documents ${row.window}, ${call.file} charges ${windowLabel(call.window)}`,
            );
          }
          if (normalizeBasis(row.basis) !== basis) {
            problems.push(
              `${label} "${surface}": documents basis ${row.basis}, ${call.file} keys on ${basis}`,
            );
          }
        }
        checked += 1;
      }
    }
    expect(problems).toEqual([]);
    expect(checked).toBeGreaterThanOrEqual(19);
  });

  it('SECURITY invariant 1 names only routes the router registers as public', () => {
    const invariant = section(
      securityMarkdown,
      /^1\. Every `\/api\/v1` route/m,
      /\n2\. Every path/,
    );
    expect(invariant.length).toBeGreaterThan(100);
    const exemptionClause = /except([\s\S]*?)\./.exec(invariant)?.[1] ?? '';
    expect(exemptionClause.length).toBeGreaterThan(10);

    const publicRoutes = new Set<string>();
    for (const file of ROUTE_FILES) {
      for (const match of read(file).matchAll(
        /app\.(get|post|put|patch|delete)\(\s*'([^']+)',\s*\{\s*config:\s*\{\s*public:\s*true/g,
      )) {
        publicRoutes.add(`${match[1]!.toUpperCase()} ${match[2]!}`);
      }
    }
    expect(publicRoutes.size).toBeGreaterThan(2);
    expect(publicRoutes.has('GET /health/ready')).toBe(false);

    const named = [...exemptionClause.matchAll(/`((?:GET|POST|PUT|PATCH|DELETE) \/[a-z/]+)`/g)].map(
      (match) => match[1]!,
    );
    expect(named.length).toBeGreaterThan(1);
    expect(named.filter((route) => !publicRoutes.has(route))).toEqual([]);
  });

  it('names the new rate-limit cases in TESTING §4.2 and the tests that run them', () => {
    const testing = read('docs/qa/TESTING.md');
    const limitsSection = section(
      testing,
      /^### 4\.2 Rate limits/m,
      /\n## /,
    );
    expect(limitsSection.length).toBeGreaterThan(200);
    const rateLimits = read('apps/api/test/security/rate-limits.test.ts');
    const suites = [
      'organise plan window',
      'organise apply window',
      'search window',
      'tracks delete window',
    ];
    for (const name of suites) {
      expect(limitsSection, `TESTING §4.2 does not name «${name}»`).toContain(`«${name}»`);
      expect(rateLimits, `rate-limits.test.ts has no describe('${name}`).toContain(
        `describe('${name}`,
      );
    }
  });
});

/* --------------------------------------------------------------------------------------------
 * DOC-A3: dead `.env.example` keys and the unimplemented 14-day retention claim
 * ------------------------------------------------------------------------------------------ */

const envExample = read('.env.example');
const envKeys = [...envExample.matchAll(/^([A-Z][A-Z0-9_]+)=/gm)].map((match) => match[1]!);

const CONSUMER_FILES = [
  'packages/config/src/index.ts',
  'package.json',
  ...files('apps').filter((file) => file.includes('/src/') && !/\.test\.tsx?$/.test(file)),
  ...files('scripts').filter((file) => !/\.test\.tsx?$/.test(file)),
  ...files('deploy'),
];
const consumerText = CONSUMER_FILES.map(read).join('\n');

describe('docs truth: environment keys and the log-retention claim (DOC-A3)', () => {
  it('finds the template keys and the consumer sources', () => {
    expect(envKeys.length).toBeGreaterThan(30);
    expect(CONSUMER_FILES.length).toBeGreaterThan(50);
  });

  it('every key in .env.example is read by a consumer', () => {
    const dead = envKeys.filter((key) => !new RegExp(`\\b${key}\\b`).test(consumerText));
    expect(dead).toEqual([]);
  });

  it('SECURITY §10 claims no age-bounded retention that neither config nor compose implements', () => {
    const privacy = section(securityMarkdown, /^## 10\. /m, /\n## /);
    expect(privacy.length).toBeGreaterThan(400);
    const config = read('packages/config/src/index.ts');
    const compose = read('deploy/docker-compose.yml');
    const ageBound = config.includes('LOG_RETENTION_DAYS') || /\bmax-age\b/.test(compose);
    if (!ageBound) {
      const bullet = /- \*\*Logs and PII\.\*\*[\s\S]*?(?=\n- \*\*)/.exec(privacy)?.[0] ?? '';
      expect(bullet.length).toBeGreaterThan(100);
      expect(bullet).not.toMatch(/14[- ]days?/);
      expect(bullet).not.toMatch(/retained at most/i);
      // The real mechanism: the container runtime's size-bounded json-file rotation.
      expect(bullet).toMatch(/json-file/);
      expect(bullet).toMatch(/10 MB|max-size/);
    }
  });
});
