/**
 * The documents in this repository claim facts about the code (AGENTS.md §3: "when you change X,
 * update Y"). `scripts/check-docs.mjs` proves the links resolve, the ADR index lists every ADR and
 * the specs carry a status line; it cannot prove the prose is true. The 2026-12-14 audit found
 * documents naming a `devices` table, an `import_jobs.updated_at` column, a `last_used_at` column,
 * eleven file paths that do not exist, a stylelint gate, a `drizzle-kit` generator, a probe file no
 * code wrote and a nightly workflow with two jobs when it has three.
 *
 * These assertions are the static half of that audit, kept so the next drift fails a test instead
 * of a reader's trust. They read files only — no Postgres, no network — and each one fails on the
 * *class* of mistake, not on one exact sentence.
 */
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { parse } from 'yaml';

const root = resolve(fileURLToPath(new URL('../', import.meta.url)));
const read = (relative: string): string => readFileSync(join(root, relative), 'utf8');

interface Snapshot {
  tables: { name: string; columns: { name: string }[] }[];
}

const snapshot = JSON.parse(read('packages/db/src/schema-snapshot.json')) as Snapshot;
const tableNames = new Set(snapshot.tables.map((table) => table.name));
const columnsByTable = new Map(
  snapshot.tables.map((table) => [table.name, new Set(table.columns.map((column) => column.name))]),
);
const rootManifest = JSON.parse(read('package.json')) as {
  dependencies?: Record<string, string>;
  devDependencies?: Record<string, string>;
  scripts?: Record<string, string>;
};
const manifestTools = new Set([
  ...Object.keys(rootManifest.dependencies ?? {}),
  ...Object.keys(rootManifest.devDependencies ?? {}),
  ...Object.keys(rootManifest.scripts ?? {}),
]);

/** Resolve a repo-relative source path that may be written without its extension. */
function repoPathExists(token: string): boolean {
  const cleaned = token.replace(/[),.;:]+$/, '');
  const candidates = [cleaned, `${cleaned}.ts`, `${cleaned}.tsx`, `${cleaned}.sql`, `${cleaned}.json`];
  return candidates.some((candidate) => existsSync(resolve(root, candidate)));
}

/** Inline code spans and fenced blocks of a Markdown document. */
function codeSegments(markdown: string): string[] {
  const fenced = [...markdown.matchAll(/```[a-z]*\n([\s\S]*?)```/g)].map((match) => match[1]!);
  const inline = [...markdown.matchAll(/`([^`\n]+)`/g)].map((match) => match[1]!);
  return [...fenced, ...inline];
}

const SQL = /\b(?:select|insert|update|delete)\b/i;
const SQL_TABLE_REF =
  /\b(?:from|into|update|join)\s+((?:[a-z_][a-z0-9_]*\.)?[a-z_][a-z0-9_]*)/gi;
const NON_TABLES = new Set([
  'values',
  'select',
  'generate_series',
  'pg_stat_activity',
  'pgboss.job',
  'pgboss',
]);

function sqlTableReferences(markdown: string): string[] {
  const refs: string[] = [];
  for (const segment of codeSegments(markdown)) {
    if (!SQL.test(segment)) continue;
    for (const match of segment.matchAll(SQL_TABLE_REF)) refs.push(match[1]!.toLowerCase());
  }
  return refs;
}

function markdownFiles(dir: string): string[] {
  const out: string[] = [];
  for (const entry of readdirSync(join(root, dir), { withFileTypes: true })) {
    const relative = `${dir}/${entry.name}`;
    if (entry.isDirectory()) out.push(...markdownFiles(relative));
    else if (entry.name.endsWith('.md')) out.push(relative);
  }
  return out;
}

const workflowFiles = readdirSync(join(root, '.github/workflows')).filter((name) =>
  name.endsWith('.yml'),
);
const workflowText = workflowFiles.map((name) => read(`.github/workflows/${name}`)).join('\n');

describe('docs truth: ARCHITECTURE §6 erDiagram (DOC-1)', () => {
  const architecture = read('docs/ARCHITECTURE.md');
  const diagram = /```mermaid\nerDiagram\n([\s\S]*?)```/.exec(architecture)?.[1] ?? '';

  it('finds the erDiagram and its entity blocks', () => {
    expect(diagram.length).toBeGreaterThan(500);
  });

  it('documents only tables and columns that exist in the migrated snapshot', () => {
    const entities = new Map<string, string[]>();
    const relations: string[] = [];
    let current: string | null = null;
    for (const raw of diagram.split('\n')) {
      const line = raw.trimEnd();
      if (!line.trim()) continue;
      const relation = /^\s{2}([a-z_][a-z0-9_]*)\s+[|}][|o-]*\{?\s*([a-z_][a-z0-9_]*)\s*:/.exec(line);
      if (relation) {
        relations.push(relation[1]!, relation[2]!);
        continue;
      }
      const start = /^\s{2}([a-z_][a-z0-9_]*)\s*\{(.*)$/.exec(line);
      if (start) {
        current = start[1]!;
        entities.set(current, []);
        const rest = start[2]!;
        if (rest.replace('}', '').trim()) entities.get(current)!.push(rest.replace('}', '').trim());
        if (rest.includes('}')) current = null;
        continue;
      }
      if (current !== null) {
        const body = line.replace('}', '').trim();
        if (body) entities.get(current)!.push(body);
        if (line.includes('}')) current = null;
      }
    }
    expect(entities.size).toBeGreaterThan(8);
    expect(relations.length).toBeGreaterThan(5);

    const problems: string[] = [];
    for (const name of relations) {
      if (!tableNames.has(name)) problems.push(`relationship names "${name}", which is not a table`);
    }
    for (const [table, rows] of entities) {
      if (!tableNames.has(table)) {
        problems.push(`entity "${table}" is not a table in the snapshot`);
        continue;
      }
      for (const row of rows) {
        const column = /^(?:[a-z_]+(?:\[\])*)\s+([a-z_][a-z0-9_]*)/.exec(row)?.[1];
        if (!column) {
          problems.push(`${table}: cannot parse column row "${row}"`);
          continue;
        }
        if (!columnsByTable.get(table)!.has(column)) {
          problems.push(`${table}.${column} is not a column in the snapshot`);
        }
      }
    }
    expect(problems).toEqual([]);
  });
});

describe('docs truth: SECURITY §3.2 STRIDE table paths (DOC-6)', () => {
  const security = read('docs/SECURITY.md');
  const section = /### 3\.2[\s\S]*?(?=\n##+ )/.exec(security)?.[0] ?? '';

  it('finds the STRIDE table', () => {
    expect(section).toContain('| # | Flow | Threat |');
    expect(section.split('\n').filter((line) => /^\| \d+ \|/.test(line)).length).toBeGreaterThanOrEqual(30);
  });

  it('names only files that exist', () => {
    const tokens = [...section.matchAll(/`([^`]+)`/g)].map((match) => match[1]!);
    // Every backticked token that looks like a source path — an absolute workspace root or a
    // relative module spelling like `routes/auth/login.ts` — must resolve in the tree.
    const paths = tokens.filter(
      (token) =>
        token.includes('/') &&
        /^(apps|packages|scripts|deploy|design|docs|routes|plugins|lib|domain|worker|jobs)(\/|$)/.test(
          token,
        ) &&
        !token.includes(' ') &&
        !token.includes('<'),
    );
    expect(paths.length).toBeGreaterThan(5);
    const missing = paths.filter((path) => !repoPathExists(path));
    expect(missing).toEqual([]);
  });
});

describe('docs truth: CI_CD §4 lists every workflow job (DOC-7)', () => {
  const ciDocs = read('docs/ops/CI_CD.md');

  it('reads the workflows directory', () => {
    expect(workflowFiles.length).toBeGreaterThan(5);
  });

  it('documents every job id defined by a workflow', () => {
    const missing: string[] = [];
    for (const name of workflowFiles) {
      const workflow = parse(read(`.github/workflows/${name}`)) as { jobs?: Record<string, unknown> };
      for (const job of Object.keys(workflow.jobs ?? {})) {
        if (!ciDocs.includes(job)) missing.push(`${name}: ${job}`);
      }
    }
    expect(missing).toEqual([]);
  });
});

describe('docs truth: the two ADR indexes agree on amendments (DOC-8)', () => {
  const adrRows = (markdown: string, pattern: RegExp): Map<string, string> => {
    const rows = new Map<string, string>();
    for (const line of markdown.split('\n')) {
      const match = pattern.exec(line);
      if (match) rows.set(match[1]!, match[2]!.trim());
    }
    return rows;
  };
  const amendments = (status: string): string[] =>
    (/amended by ([0-9, and]+)/.exec(status)?.[1] ?? '')
      .split(/[ ,]+/)
      .map((value) => value.trim())
      .filter((value) => /^\d{4}$/.test(value))
      .sort();
  const superseded = (status: string): string | null =>
    /Superseded by (\d{4})/.exec(status)?.[1] ?? null;

  const architectureRows = adrRows(
    read('docs/ARCHITECTURE.md'),
    /^\| \[(\d{4})\]\(adr\/[^)]+\) \|[^|]*\| (.+?) \|$/,
  );
  const readmeRows = adrRows(
    read('docs/adr/README.md'),
    /^\| \[(\d{4})\]\([^)]+\) \|[^|]*\| (.+?) \| [^|]+ \|$/,
  );

  it('parses both index tables', () => {
    expect(architectureRows.size).toBeGreaterThan(15);
    expect(readmeRows.size).toBe(architectureRows.size);
  });

  it('agrees on every ADR status and amendment set', () => {
    const mismatches: string[] = [];
    for (const [id, status] of architectureRows) {
      const other = readmeRows.get(id);
      if (other === undefined) continue;
      if (
        amendments(status).join(',') !== amendments(other).join(',') ||
        superseded(status) !== superseded(other)
      ) {
        mismatches.push(`${id}: ARCHITECTURE "${status}" vs README "${other}"`);
      }
    }
    expect(mismatches).toEqual([]);
  });
});

describe('docs truth: operator SQL matches the schema (DOC-2, DOC-3)', () => {
  const opsFiles = ['docs/ops/RUNBOOK.md', 'docs/ops/OBSERVABILITY.md'] as const;
  const IMPORT_STATUSES = new Set(['queued', 'running', 'succeeded', 'failed', 'partial']);

  it('references only tables that exist in the snapshot', () => {
    const unknown: string[] = [];
    for (const file of opsFiles) {
      for (const ref of sqlTableReferences(read(file))) {
        const bare = ref.includes('.') ? ref.split('.')[1]! : ref;
        if (NON_TABLES.has(ref) || NON_TABLES.has(bare)) continue;
        if (!tableNames.has(bare)) unknown.push(`${file}: ${ref}`);
      }
    }
    expect(unknown).toEqual([]);
  });

  it('never reads the refresh_tokens.last_used_at column that does not exist', () => {
    for (const file of opsFiles) {
      expect(read(file), `${file} mentions last_used_at`).not.toContain('last_used_at');
    }
  });

  it('queries import_jobs with the real status vocabulary and no invented updated_at column', () => {
    const problems: string[] = [];
    for (const file of opsFiles) {
      for (const segment of codeSegments(read(file))) {
        if (!/\bimport_jobs\b/i.test(segment) || !SQL.test(segment)) continue;
        if (/\bupdated_at\b/.test(segment)) {
          problems.push(`${file}: import_jobs has no updated_at column`);
        }
        for (const match of segment.matchAll(/status\s*(?:not\s+)?in\s*\(([^)]*)\)/gi)) {
          for (const literal of match[1]!.split(',')) {
            const value = literal.trim().replace(/^'|'$/g, '');
            if (value && !IMPORT_STATUSES.has(value)) {
              problems.push(`${file}: "${value}" is not an import_jobs status`);
            }
          }
        }
        for (const match of segment.matchAll(/status\s*=\s*'([^']+)'/gi)) {
          if (!IMPORT_STATUSES.has(match[1]!)) {
            problems.push(`${file}: "${match[1]}" is not an import_jobs status`);
          }
        }
      }
    }
    expect(problems).toEqual([]);
  });
});

describe('docs truth: documented gates and generators exist (DOC-5, ARCH-2)', () => {
  it('every "Enforcement: <tool>" claim names a tool the repo actually has', () => {
    const docs = [...markdownFiles('docs'), ...markdownFiles('design')];
    expect(docs.length).toBeGreaterThan(15);
    const problems: string[] = [];
    for (const file of docs) {
      for (const line of read(file).split('\n')) {
        const match = /^\s*Enforcement:\s*`?([a-z][a-z0-9-]*)/i.exec(line);
        if (!match) continue;
        const tool = match[1]!.toLowerCase();
        if (!manifestTools.has(tool) && !workflowText.includes(tool)) {
          problems.push(`${file}: claims "${tool}" enforces something, and it is not a dependency or script`);
        }
      }
    }
    expect(problems).toEqual([]);
  });

  it('a migration generator named in the docs is a real dependency or script', () => {
    const named = ['drizzle-kit'];
    const text = ['docs/ARCHITECTURE.md', 'docs/qa/TESTING.md'].map(read).join('\n');
    expect(text).toContain('Migrations');
    const phantom = named.filter((tool) => text.includes(tool) && !manifestTools.has(tool));
    expect(phantom).toEqual([]);
  });
});
