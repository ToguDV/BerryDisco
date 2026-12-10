import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';

/**
 * The design-system gate: no component may invent a visual value.
 *
 * `DESIGN_SYSTEM.md` §1.4 says the allow-list of literals is "nothing visual", and §11 item 3 says
 * no hex, rgb, px length, ms or shadow literal. This test is the enforceable half of that
 * sentence — stylelint plays this role for the desktop and `custom_lint` played it for Flutter;
 * React Native has no equivalent linter, so the gate is a source scan.
 *
 * What it checks, in every `.ts`/`.tsx` outside the token generator, `theme.ts` and the one
 * documented `app.config.js` exception:
 *  - no hex colour, `rgb()`, `rgba()`, `hsl()` or `hsla()` literal, and no named colour
 *    (`'white'`, `'transparent'`, …) on a colour style property;
 *  - no `fontSize`, `fontFamily`, `fontWeight`, `letterSpacing` or `borderRadius` numeric/string literal;
 *  - no metric literal — padding/margin/gap/inset/size/line-height/opacity/elevation, border
 *    widths, shadow opacity/radius, `zIndex` or `aspectRatio` — either as a style property or
 *    as a numeric JSX prop (`<Icon size={20}>`, `<Skeleton width={160}>`);
 *  - no numeric `scale`/`rotate` inside a `transform` (layout transforms over expressions,
 *    such as a drag offset, are layout arithmetic and stay allowed);
 *  - no `boxShadow` literal at all (shadows are tokens, and React Native uses `theme.shadow`).
 *
 * Layout arithmetic is allowed because it is not a design value: `0`, `1` and `-1` (absence, a flex
 * factor, an inset), percentages (`'100%'`, `` `${n}%` ``) and expressions over tokens
 * (`box / 2`, `theme.space[20] * 2`) read as layout math, not as a value someone invented.
 *
 * The walk covers `src/` and `app/` — app code. `e2e/` is Playwright harness code that imports the
 * tokens it asserts against, so it is out of scope rather than allow-listed; `app.config.js` stays
 * the only file exception, for the reason below.
 *
 * `Gap` (`src/features/auth/presentation/authPane.tsx`) is the one numeric JSX prop whose number is
 * a scale *index* rather than a dp value: `size={6}` means `theme.space[6]`. It is exempt by name
 * because its prop type (`2 | 3 | 4 | 6 | 8`) already restricts it to keys of the space scale.
 */

const root = join(__dirname, '..', '..');
const ALLOWED = new Set([
  join(root, 'src', 'design', 'tokens.g.ts'),
  join(root, 'src', 'design', 'theme.ts'),
  // Carries the canvas colour as the one documented exception (§1.4); `appConfig.test.ts` asserts
  // it equals `color.surface.canvas`.
  join(root, 'app.config.js'),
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
/**
 * A named colour on a colour property (`borderBottomColor: 'transparent'` was the live
 * instance). Scoped to `*Color`/`color` keys: a palette field like Button's `bg` is a
 * component-local alias, not a style property, and stays for the token review to judge.
 */
const namedColourLiteral =
  /\b(?:\w*Color|color)\s*:\s*['"](?:white|black|transparent|red|green|blue|yellow|orange|purple|pink|brown|grey|gray|cyan|magenta)\b/;
const typeLiteral = /\b(fontSize|fontFamily|fontWeight|letterSpacing|borderRadius)\s*:\s*(?:-?\d|'|"|`)/;
const shadowLiteral = /\bboxShadow\b/;
/** A numeric scale/rotation is a design value; a transform over an expression is layout math. */
const transformLiteral = /\btransform\s*:\s*\[[^\]]*\b(?:scale|scaleX|scaleY|rotate)\s*:\s*-?\d/;

/** Everything §1.4 calls a length: a box edge, a gap, a text run or a layer. */
const METRICS = [
  'padding',
  'paddingHorizontal',
  'paddingVertical',
  'paddingTop',
  'paddingBottom',
  'paddingLeft',
  'paddingRight',
  'paddingStart',
  'paddingEnd',
  'margin',
  'marginHorizontal',
  'marginVertical',
  'marginTop',
  'marginBottom',
  'marginLeft',
  'marginRight',
  'marginStart',
  'marginEnd',
  'gap',
  'rowGap',
  'columnGap',
  'height',
  'width',
  'minHeight',
  'minWidth',
  'maxHeight',
  'maxWidth',
  'top',
  'right',
  'bottom',
  'left',
  'opacity',
  'lineHeight',
  'elevation',
  'borderWidth',
  'borderTopWidth',
  'borderBottomWidth',
  'borderLeftWidth',
  'borderRightWidth',
  'borderStartWidth',
  'borderEndWidth',
  'shadowOpacity',
  'shadowRadius',
  'zIndex',
  'aspectRatio',
].join('|');

/** A JSX attribute that pushes a dp value into a component, e.g. `<Icon size={20}>`. */
const JSX_METRICS =
  'size|width|height|minWidth|maxWidth|minHeight|maxHeight|opacity|lineHeight|gap|rowGap|columnGap|radius|strokeWidth|elevation|hitSlop';

/** The three numbers that are layout arithmetic rather than design values (§1.4). */
const ARITHMETIC = new Set(['0', '1', '-1']);

const metricValue = new RegExp(`\\b(${METRICS})\\s*:\\s*(-?\\d+(?:\\.\\d+)?)\\b`, 'g');
const metricString = new RegExp(`\\b(${METRICS})\\s*:\\s*(['"\`][^'"\`]*['"\`])`, 'g');
const metricConditional = new RegExp(`\\b(${METRICS})\\s*:\\s*[^?\\n]*\\?([^:\\n]+):([^,\\n}]+)`, 'g');
const jsxMetricValue = new RegExp(`\\b(${JSX_METRICS})\\s*=\\{\\s*(-?\\d+(?:\\.\\d+)?)\\s*\\}`, 'g');
const jsxMetricConditional = new RegExp(`\\b(${JSX_METRICS})\\s*=\\{\\s*[^?\\n]*\\?([^:\\n]+):([^}\\n]+)`, 'g');
const gapIndex = new RegExp('\\bGap\\s+size=\\{\\s*\\d+\\s*\\}', 'g');

/**
 * Numbers left in a fragment once token paths, quoted strings and percentages are removed. Token
 * indices (`theme.space[2]`) and percentage arithmetic (`x * 100`) are layout math, so they are
 * stripped before the check; anything that survives is a literal someone typed.
 */
function strayNumbers(fragment: string): string[] {
  const stripped = fragment
    .replace(/theme(?:\.[A-Za-z0-9_]+|\[[^\]]+\])+/g, 'TOKEN')
    .replace(/'[^']*'|"[^"]*"|`[^`]*`/g, 'STRING')
    .replace(/\b[A-Za-z_$][\w$]*/g, 'IDENT');
  return [...stripped.matchAll(/-?\d+(?:\.\d+)?/g)]
    .map((match) => match[0])
    .filter((number) => !ARITHMETIC.has(number));
}

/** `'100%'`, `'90%'`, `` `${value}%` ``: percentages are layout, not design values (§1.4). */
function isPercentage(literal: string | undefined): boolean {
  return /^\s*['"`][^'"`]*%['"`]\s*$/.test(literal ?? '');
}

function inspect(line: string): string[] {
  const problems: string[] = [];

  for (const match of line.matchAll(metricValue)) {
    const value = match[2] ?? '';
    if (!ARITHMETIC.has(value)) problems.push(`metric literal ${match[1]}: ${value}`);
  }
  for (const match of line.matchAll(metricString)) {
    const value = match[2] ?? '';
    if (!isPercentage(value)) problems.push(`metric literal ${match[1]}: ${value}`);
  }
  for (const match of line.matchAll(metricConditional)) {
    const branches = strayNumbers(`${match[2] ?? ''} ${match[3] ?? ''}`);
    if (branches.length > 0) problems.push(`metric literal in a conditional ${match[1]}: ${branches.join(', ')}`);
  }

  const jsx = line.replace(gapIndex, 'GAP');
  for (const match of jsx.matchAll(jsxMetricValue)) {
    const value = match[2] ?? '';
    if (!ARITHMETIC.has(value)) problems.push(`metric JSX prop ${match[1]}={${value}}`);
  }
  for (const match of jsx.matchAll(jsxMetricConditional)) {
    const branches = strayNumbers(`${match[2] ?? ''} ${match[3] ?? ''}`);
    if (branches.length > 0) problems.push(`metric JSX prop in a conditional ${match[1]}: ${branches.join(', ')}`);
  }

  return problems;
}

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
      const problems: string[] = [];
      if (colourLiteral.test(code)) problems.push('colour literal');
      if (namedColourLiteral.test(code)) problems.push('named colour literal');
      if (typeLiteral.test(code)) problems.push('type/radius literal');
      if (shadowLiteral.test(code)) problems.push('shadow literal');
      if (transformLiteral.test(code)) problems.push('transform scale/rotate literal');
      problems.push(...inspect(code));
      problems.forEach((problem) => offenders.push(`${index + 1}: ${problem} — ${line.trim()}`));
    });
    expect(offenders).toEqual([]);
  });
});
