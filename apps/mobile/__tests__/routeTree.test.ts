import { readdirSync, readFileSync } from 'node:fs';
import { join, relative, sep } from 'node:path';
import ts from 'typescript';

/**
 * The route-tree gate: `app/` contains routes and nothing else.
 *
 * `expo-router` builds its module context with `require.context(appRoot, true, /\.tsx?$/)`, so
 * every file under `app/` — in every subdirectory, whatever its name — is imported when the route
 * tree is collected, and therefore bundled for **every** platform. Two things go wrong when a file
 * there is not a route:
 *
 * 1. A test file is bundled into the app. `Android Bundling failed` names the reason exactly:
 *    `@testing-library/react-native/dist/helpers/logger.js` imports Node's `console`, and the
 *    native runtime has no Node standard library. The web export hides this, because the web
 *    bundle can resolve `console`; only the native bundle fails, so the failure appears in
 *    `pnpm dev:mobile` and never in `pnpm test:e2e:design`.
 * 2. A module without a default export becomes a route that renders nothing, and dev mode warns
 *    `Route "./Providers.tsx" is missing the required default export`. It also ships a route and a
 *    chunk that no screen links to.
 *
 * The shell's test therefore lives in `__tests__/`, beside `app/`, and app-wide wiring (the
 * provider stack) lives in `src/core/providers.tsx`. This test is what keeps a `*.test.tsx` from
 * being colocated in `app/` again, which is the mistake the failure above came from.
 *
 * Special files (`+html`, `+not-found`, `+middleware`, `+api`) are allowed to have no default
 * export; expo-router handles them by convention.
 */

const appDir = join(__dirname, '..', 'app');
const SOURCE = /\.(?:[jt]sx?)$/;
const TEST_FILE = /\.(?:test|spec)\.[jt]sx?$/;
const TEST_DIR = /(?:^|[\\/])(?:__tests__|__mocks__|__fixtures__|__snapshots__)(?:[\\/]|$)/;

function walk(directory: string): string[] {
  const entries = readdirSync(directory, { withFileTypes: true });
  return entries.flatMap((entry) => {
    const path = join(directory, entry.name);
    return entry.isDirectory() ? walk(path) : [path];
  });
}

/**
 * True when the module exports a default binding: `export default …`, `export default function`,
 * or `export { X as default }`. Parsed rather than grepped so a `default` inside a comment, a
 * string or a JSDoc example cannot satisfy the gate.
 */
function hasDefaultExport(filePath: string, source: string): boolean {
  const kind = filePath.endsWith('.tsx') ? ts.ScriptKind.TSX : ts.ScriptKind.TS;
  const parsed = ts.createSourceFile(filePath, source, ts.ScriptTarget.Latest, true, kind);
  return parsed.statements.some((node) => {
    if (ts.isExportAssignment(node)) return !node.isExportEquals;
    if (ts.isExportDeclaration(node)) {
      const clause = node.exportClause;
      return Boolean(
        clause &&
          ts.isNamedExports(clause) &&
          clause.elements.some((element) => (element.name.text ?? '') === 'default'),
      );
    }
    const modifiers = ts.canHaveModifiers(node) ? ts.getModifiers(node) : undefined;
    return Boolean(modifiers?.some((modifier) => modifier.kind === ts.SyntaxKind.DefaultKeyword));
  });
}

const files = walk(appDir)
  .map((path) => relative(appDir, path).split(sep).join('/'))
  .sort();

describe('the route tree', () => {
  it('has files to check, so a moved tree cannot make this gate vacuous', () => {
    expect(files.length).toBeGreaterThan(10);
    expect(files).toContain('_layout.tsx');
  });

  it('holds no test files, because expo-router bundles every file under app/', () => {
    const offenders = files.filter((file) => TEST_FILE.test(file) || TEST_DIR.test(file));

    expect(offenders).toEqual([]);
    if (offenders.length > 0) {
      throw new Error(
        `Move these out of app/ into __tests__/: ${offenders.join(', ')}. ` +
          'A test under app/ is imported by expo-router\'s route collection and breaks the ' +
          'Android bundle on Node\'s "console" module.',
      );
    }
  });

  it('holds no modules without a default export, so no file there becomes a phantom route', () => {
    const offenders = files
      .filter((file) => SOURCE.test(file))
      // `+html`, `+not-found`, `+middleware`, `+api` are special files: expo-router reads them by
      // name, not through their default export.
      .filter((file) => !(file.split('/').pop() ?? '').startsWith('+'))
      .filter((file) => {
        const path = join(appDir, file);
        return !hasDefaultExport(path, readFileSync(path, 'utf8'));
      });

    expect(offenders).toEqual([]);
    if (offenders.length > 0) {
      throw new Error(
        `${offenders.join(', ')} ${offenders.length === 1 ? 'has' : 'have'} no default export. ` +
          'expo-router treats every file under app/ as a route, so move app-wide modules ' +
          '(providers, helpers, constants) into src/.',
      );
    }
  });
});
