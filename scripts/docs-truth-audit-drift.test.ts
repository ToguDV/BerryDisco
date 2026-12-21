/**
 * 2026-12-20 audit, package `docdrift` (DOC-B1, DOC-B2).
 *
 * `scripts/docs-truth.test.ts` (2026-12-14 audit) proves the tables, columns, paths, jobs and ADR
 * indexes named by the documents exist. It cannot see two other classes of drift this audit found:
 *
 *   - DOC-B1: a product acceptance criterion naming error codes the contract cannot emit
 *     (`401 token_expired` / `refresh_reuse_detected` for `POST /auth/refresh`, while API.md §3.3,
 *     ADR-0004 and `apps/api/src/lib/auth.ts` all answer the uniform `401 invalid_grant`).
 *   - DOC-B2: the design document's route list naming routes the desktop router does not register
 *     (`/upload`, `/collections/:id`) with parameter names the router does not use (`:id`, `:slug`),
 *     contradicting its own next sentence ("overlays are NOT routes"), and a "Known documentation
 *     gap" block still claiming `docs/adr/0007-client-state-and-offline.md` does not exist.
 *
 * These assertions read files only — no Postgres, no network — and fail on the class of mistake:
 * a code that is not in the contract, a route that is not in the router, an ADR claimed missing
 * while it is on disk.
 */
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { parse } from 'yaml';

const root = resolve(fileURLToPath(new URL('../', import.meta.url)));
const read = (relative: string): string => readFileSync(join(root, relative), 'utf8');

/**
 * A dated audit report is a point-in-time record: it quotes the defect it found (the missing
 * error code, the stale "not yet in docs/adr" claim), so the document-vs-tree guards below skip
 * it. The guards are about the living documents, not about the history of their mistakes.
 */
const isAuditReport = (file: string): boolean => /(^|\/)AUDIT_[^/]*\.md$/.test(file);

function markdownFiles(dir: string): string[] {
  const out: string[] = [];
  for (const entry of readdirSync(join(root, dir), { withFileTypes: true })) {
    const relative = `${dir}/${entry.name}`;
    if (entry.isDirectory()) out.push(...markdownFiles(relative));
    else if (entry.name.endsWith('.md')) out.push(relative);
  }
  return out;
}

interface OpenApiDoc {
  components?: {
    schemas?: {
      Error?: {
        properties?: { error?: { properties?: { code?: { enum?: string[] } } } };
      };
      ImportError?: {
        properties?: { code?: { enum?: string[] } };
      };
    };
  };
}

const openapi = parse(read('docs/api/openapi.yaml')) as OpenApiDoc;
const topLevelErrorCodes = new Set(
  openapi.components?.schemas?.Error?.properties?.error?.properties?.code?.enum ?? [],
);
// Import jobs carry their own closed failure enum (`ImportError.code`); `file_damaged` is valid
// there while not being a top-level `Error.code`, so PRODUCT_SPEC §7 may name codes from either.
const importErrorCodes = new Set(
  openapi.components?.schemas?.ImportError?.properties?.code?.enum ?? [],
);
const errorCodes = new Set([...topLevelErrorCodes, ...importErrorCodes]);

const snapshot = JSON.parse(read('packages/db/src/schema-snapshot.json')) as {
  tables: { name: string; columns: { name: string }[] }[];
};
const columnNames = new Set(snapshot.tables.flatMap((table) => table.columns.map((column) => column.name)));

describe('docs truth: PRODUCT_SPEC names only contract error codes (DOC-B1)', () => {
  const productSpec = read('docs/product/PRODUCT_SPEC.md');
  // §7 is the acceptance criteria a client implementer reads for error behaviour; §11 is the
  // register of undecided questions and names things on purpose that the contract does not have.
  const section7 = /^## 7\. [\s\S]*?(?=^## 8\. )/m.exec(productSpec)?.[0] ?? '';

  it('reads the Error.code enum from the contract', () => {
    expect(topLevelErrorCodes.size).toBeGreaterThanOrEqual(10);
    expect(topLevelErrorCodes.has('invalid_grant')).toBe(true);
    expect(importErrorCodes.has('file_damaged')).toBe(true);
    expect(section7.length).toBeGreaterThan(2000);
  });

  it('names only Error.code values in §7', () => {
    // A snake_case backticked token in the acceptance criteria is an error code unless it names a
    // database column (`error_code` on `import_jobs`), which is a field, not a code the client
    // branches on.
    const tokens = [...section7.matchAll(/`([a-z][a-z0-9]*(?:_[a-z0-9]+)+)`/g)].map((match) => match[1]!);
    const codes = [...new Set(tokens.filter((token) => !columnNames.has(token)))];
    expect(codes.length).toBeGreaterThan(2);
    expect(codes.filter((code) => !errorCodes.has(code))).toEqual([]);
  });

  it('AC-06 expects the uniform invalid_grant, not a distinguishing code', () => {
    const ac06 = /- \*\*AC-06\*\*[\s\S]*?(?=\n- \*\*AC-07\*\*)/.exec(section7)?.[0] ?? '';
    expect(ac06).not.toBe('');
    expect(ac06).toContain('`invalid_grant`');
    expect(ac06).not.toContain('token_expired');
    expect(ac06).not.toContain('refresh_reuse_detected');
  });

  it('never mentions refresh_reuse_detected anywhere under docs/', () => {
    const hits = markdownFiles('docs')
      .filter((file) => !isAuditReport(file))
      .filter((file) => read(file).includes('refresh_reuse_detected'));
    expect(hits).toEqual([]);
  });
});

describe('docs truth: DESIGN §3.1 route list matches the desktop router (DOC-B2)', () => {
  const design = read('design/DESIGN.md');
  const app = read('apps/desktop/src/renderer/src/App.tsx');
  const section31 = /^### 3\.1 Desktop \(Electron\)[\s\S]*?(?=^## 4\. )/m.exec(design)?.[0] ?? '';
  const paragraph =
    section31
      .split(/\n\s*\n/)
      .find((block) => block.includes('Routes are addressable')) ?? '';

  // Every `<Route path="…">` the desktop registers, minus the `*` 404 fallback: that one is not
  // an addressable route, it is the state for an address that does not exist.
  const routerPaths = [...app.matchAll(/<Route\s+path="([^"]+)"/g)]
    .map((match) => match[1]!)
    .filter((path) => path !== '*');
  // Parameter *names* may differ between a doc and the router; the shape may not.
  const shape = (path: string): string => path.replace(/:[A-Za-z0-9_]+/g, ':');

  it('reads the router and the route paragraph', () => {
    expect(routerPaths).toContain('/');
    expect(routerPaths).toContain('/albums/:albumId');
    expect(routerPaths).toContain('/needs-review');
    expect(routerPaths).toContain('/settings');
    expect(paragraph).not.toBe('');
  });

  it('lists exactly the routes the desktop router registers', () => {
    const listed = [...paragraph.matchAll(/`(\/[^`]*)`/g)].map((match) => match[1]!);
    expect(listed.length).toBeGreaterThan(5);
    expect(new Set(listed.map(shape))).toEqual(new Set(routerPaths.map(shape)));
    // Shape equality would forgive a renamed parameter (`:id` for `:albumId`); the router's names
    // are the ones a deep link or a screenshot in a bug report carries.
    const unknown = listed.filter((path) => !routerPaths.includes(path));
    expect(unknown).toEqual([]);
  });

  it('does not name /upload or /collections as routes', () => {
    const listed = [...paragraph.matchAll(/`(\/[^`]*)`/g)].map((match) => match[1]!);
    expect(listed.map(shape)).not.toContain('/upload');
    expect(listed.map(shape)).not.toContain('/collections');
    expect(design).not.toContain('`/collections/:id`');
    expect(design).not.toContain('`/upload`');
  });
});

describe('docs truth: cited ADRs exist and no stale gap is claimed (DOC-B2)', () => {
  const ADR_PATH = /adr\/\d{4}-[a-z0-9-]+\.md/g;
  const files = ['design/DESIGN.md', ...markdownFiles('docs')].filter((file) => !isAuditReport(file));

  /** An ADR path may be written relative to the citing file, the repo root or `docs/`. */
  const resolves = (from: string, token: string): boolean =>
    [
      resolve(root, dirname(from), token),
      resolve(root, token),
      resolve(root, 'docs', token),
    ].some(existsSync);

  it('every adr/NNNN-*.md path cited from the documents resolves', () => {
    // Regression guard: passes on the unfixed tree. It fails the day a citation is renamed or
    // deleted without the citing sentence.
    const cited: string[] = [];
    const missing: string[] = [];
    for (const file of files) {
      for (const token of read(file).match(ADR_PATH) ?? []) {
        cited.push(token);
        if (!resolves(file, token)) missing.push(`${file} → ${token}`);
      }
    }
    expect(cited.length).toBeGreaterThan(50);
    expect(missing).toEqual([]);
  });

  it('no document claims an ADR is not yet in docs/adr/ while the file exists', () => {
    // Fails on the unfixed tree: DESIGN.md's "Known documentation gap" blockquote says
    // `adr/0007-client-state-and-offline.md` "is not yet in `docs/adr/`" and the file is there.
    const CLAIM = /not yet in\s*`?docs\/adr\/?`?|Known documentation gap|not yet landed|has not landed/i;
    const stale: string[] = [];
    for (const file of files) {
      for (const block of read(file).split(/\n\s*\n/)) {
        if (!CLAIM.test(block)) continue;
        for (const token of block.match(ADR_PATH) ?? []) {
          if (resolves(file, token)) stale.push(`${file} claims ${token} is missing, but it exists`);
        }
      }
    }
    expect(stale).toEqual([]);
  });
});
