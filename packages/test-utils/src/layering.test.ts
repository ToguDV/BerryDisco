/**
 * The dependency-direction rule from `docs/ARCHITECTURE.md` §4, as a test instead of a sentence.
 *
 * The document claimed the rule was "enforced (eslint boundaries + `turbo` pipeline)", and neither
 * existed: there is no `turbo` in this repository (ADR-0001's no-task-runner amendment) and no
 * `no-restricted-imports` rule in `eslint.config.js`. Meanwhile the rule itself was already broken
 * — `packages/test-utils` imported `apps/api/src/lib/auth.ts` across three directory levels, which
 * is how a package ends up depending on an application. The code moved to `@berrydisco/auth`; this
 * file is what keeps the next one out.
 *
 * Scanned by regular expression over source text, not by the TypeScript compiler: a boundary
 * violation is a string, and importing the compiler to find a string would make `pnpm test` slower
 * than the rule is worth.
 */
import { readdir, readFile } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

const root = resolve(new URL('../../../', import.meta.url).pathname);

const SOURCE_ROOTS = [
  'packages/contracts/src',
  'packages/config/src',
  'packages/db/src',
  'packages/auth/src',
  'packages/fs/src',
  'packages/redact/src',
  'packages/enrichment/src',
  'packages/lyrics/src',
  'packages/soulseek/src',
  'packages/test-utils/src',
  'apps/api/src',
  'apps/worker/src',
  'apps/desktop/src',
];

interface ImportedFile {
  file: string;
  specifier: string;
}

async function walk(dir: string): Promise<string[]> {
  const entries = await readdir(dir, { withFileTypes: true }).catch(() => []);
  const files: string[] = [];
  for (const entry of entries) {
    const full = join(dir, entry.name);
    if (entry.isDirectory()) {
      if (entry.name === 'node_modules' || entry.name === 'dist') continue;
      files.push(...(await walk(full)));
    } else if (/\.(ts|tsx|mts)$/.test(entry.name) && !entry.name.endsWith('.d.ts')) {
      files.push(full);
    }
  }
  return files;
}

const SPECIFIER = /(?:from\s+|import\s*\(\s*|import\s+)'([^']+)'/g;

async function relativeImports(): Promise<ImportedFile[]> {
  const found: ImportedFile[] = [];
  for (const sourceRoot of SOURCE_ROOTS) {
    for (const file of await walk(join(root, sourceRoot))) {
      const text = await readFile(file, 'utf8');
      for (const match of text.matchAll(SPECIFIER)) {
        const specifier = match[1]!;
        if (!specifier.startsWith('.')) continue;
        found.push({ file: file.slice(root.length + 1), specifier });
      }
    }
  }
  return found;
}

function packageOf(repoPath: string): string {
  const [scope, name] = repoPath.split('/');
  return `${scope}/${name}`;
}

interface ResolvedImport extends ImportedFile {
  target: string;
}

/**
 * Relative specifiers resolved against the importing file's own directory.
 * The string-only check above cannot see `../../../api/src/lib/redact.js` written
 * from `apps/desktop/src/main/`: there is no `apps/<name>/` segment in it. Resolving
 * the path is what turns that spelling into the boundary violation it is.
 */
async function resolvedImports(): Promise<ResolvedImport[]> {
  const found: ResolvedImport[] = [];
  for (const sourceRoot of SOURCE_ROOTS) {
    for (const file of await walk(join(root, sourceRoot))) {
      const text = await readFile(file, 'utf8');
      for (const match of text.matchAll(SPECIFIER)) {
        const specifier = match[1]!;
        if (!specifier.startsWith('.')) continue;
        const abs = resolve(dirname(file), specifier).replace(/\.js$/, '.ts');
        found.push({
          file: file.slice(root.length + 1),
          specifier,
          target: abs.startsWith(root) ? abs.slice(root.length + 1) : abs,
        });
      }
    }
  }
  return found;
}

describe('dependency direction (docs/ARCHITECTURE.md §4)', () => {
  it('actually reads the source tree, so the checks below cannot pass vacuously', async () => {
    let files = 0;
    for (const sourceRoot of SOURCE_ROOTS) files += (await walk(join(root, sourceRoot))).length;

    // Roughly 200 real source files across the workspace; the floor only has to catch a broken
    // walk (renamed root, unreadable directory) that would make every assertion below trivially true.
    expect(files).toBeGreaterThan(50);
    expect((await relativeImports()).length).toBeGreaterThan(50);
  });

  it('no package imports from an application', async () => {
    const violations = (await relativeImports())
      .filter(({ file }) => file.startsWith('packages/'))
      .filter(({ specifier }) => /(^|\/)apps\//.test(specifier));

    expect(violations.map((v) => `${v.file} -> ${v.specifier}`)).toEqual([]);
  });

  it('no application imports from another application', async () => {
    const violations = (await relativeImports())
      .filter(({ file }) => file.startsWith('apps/'))
      .filter(({ file, specifier }) => {
        const target = packageOf(file);
        return [...specifier.matchAll(/(?:^|\/)(apps\/[a-z]+)\//g)].some(
          (match) => match[1] !== target,
        );
      });

    expect(violations.map((v) => `${v.file} -> ${v.specifier}`)).toEqual([]);
  });

  it('no package resolves into an application through an up-and-over relative path', async () => {
    const violations = (await resolvedImports())
      .filter(({ file }) => file.startsWith('packages/'))
      .filter(({ target }) => target.startsWith('apps/'));

    expect(violations.map((v) => `${v.file} -> ${v.specifier} (${v.target})`)).toEqual([]);
  });

  it('no application source resolves into another application, whatever spelling the path uses', async () => {
    const violations = (await resolvedImports())
      .filter(({ file }) => file.startsWith('apps/'))
      .filter(
        ({ file, target }) =>
          target.startsWith('apps/') && packageOf(target) !== packageOf(file),
      );

    expect(violations.map((v) => `${v.file} -> ${v.specifier} (${v.target})`)).toEqual([]);
  });

  it('keeps SQL out of the route files (AGENTS.md §5, ARCHITECTURE §5 rule 1)', async () => {
    const offenders: string[] = [];
    for (const file of await walk(join(root, 'apps/api/src/routes'))) {
      const text = await readFile(file, 'utf8');
      for (const match of text.matchAll(/ctx\.sql\s*(?:<[^>]*>)?`/g)) {
        const line = text.slice(0, match.index).split('\n').length;
        offenders.push(`${file.slice(root.length + 1)}:${line}`);
      }
    }

    expect(offenders).toEqual([]);
  });
});
