import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';

/**
 * The design-system gate: no component may invent a visual value.
 *
 * `DESIGN_SYSTEM.md` §1.4 says the allow-list of literals is empty for colour and type. This
 * test is the enforceable half of that sentence — stylelint plays this role for the desktop and
 * `custom_lint` played it for Flutter; React Native has no equivalent linter, so the gate is a
 * source scan.
 *
 * What it checks, in every `.tsx` outside the token generator and `theme.ts`:
 *  - no hex colour, `rgb()`, `rgba()`, `hsl()` literal;
 *  - no `fontSize`, `fontFamily`, `letterSpacing` or `borderRadius` numeric/string literal.
 * Layout arithmetic (flex, percentages, 0) is allowed: those are not design values.
 */

const root = join(__dirname, '..', '..');
const ALLOWED = new Set([
  join(root, 'src', 'design', 'tokens.g.ts'),
  join(root, 'src', 'design', 'theme.ts'),
  join(root, 'app.config.js'),
  join(root, 'e2e', 'mockApi.ts'),
  join(root, 'e2e', 'design.spec.ts'),
]);

function walk(dir: string): string[] {
  const out: string[] = [];
  for (const entry of readdirSync(dir)) {
    if (entry === 'node_modules' || entry.startsWith('.')) continue;
    const full = join(dir, entry);
    const info = statSync(full);
    if (info.isDirectory()) out.push(...walk(full));
    else if (full.endsWith('.tsx') || full.endsWith('.ts')) out.push(full);
  }
  return out;
}

const files = [...walk(join(root, 'src')), ...walk(join(root, 'app'))].filter(
  (file) => !file.endsWith('.test.ts') && !file.endsWith('.test.tsx') && !ALLOWED.has(file),
);

const colourLiteral = /(#[0-9a-fA-F]{3,8}\b)|\brgba?\s*\(|\bhsla?\s*\(/;
const typeLiteral = /\b(fontSize|fontFamily|letterSpacing|borderRadius)\s*:\s*(?:-?\d|'|"|`)/;

describe('no raw visual values (DESIGN_SYSTEM §1.4)', () => {
  it('scans the app', () => {
    expect(files.length).toBeGreaterThan(10);
  });

  it.each(files.map((file) => [relative(root, file), file] as const))('%s', (_name, file) => {
    const source = readFileSync(file, 'utf8');
    const offenders: string[] = [];
    source.split('\n').forEach((line, index) => {
      // Comments may quote a token or a colour to explain a decision.
      const code = line.replace(/\/\/.*$/, '').replace(/\/\*.*?\*\//g, '');
      if (colourLiteral.test(code)) offenders.push(`${index + 1}: colour literal — ${line.trim()}`);
      if (typeLiteral.test(code)) offenders.push(`${index + 1}: type/radius literal — ${line.trim()}`);
    });
    expect(offenders).toEqual([]);
  });
});
