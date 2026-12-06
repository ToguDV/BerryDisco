#!/usr/bin/env node
/**
 * Generates the client token artefacts from design/tokens.json.
 *
 * Output:
 *   packages/design-tokens/dist/tokens.css     CSS custom properties + type utilities (desktop)
 *   packages/design-tokens/dist/tokens.json    flat resolved values for non-CSS consumers
 *   apps/mobile/src/design/tokens.g.ts         TypeScript constants for the Android client
 *
 * design/tokens.json is normative. This script must never introduce a value that
 * is not present there (aliases are resolved, never composed by hand).
 */
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const root = resolve(here, '../../..');
const sourcePath = join(root, 'design/tokens.json');
const outDir = resolve(here, '../dist');
const cssPath = join(outDir, 'tokens.css');
const jsonPath = join(outDir, 'tokens.json');
const tsDir = resolve(root, 'apps/mobile/src/design');
const tsPath = join(tsDir, 'tokens.g.ts');

const source = JSON.parse(readFileSync(sourcePath, 'utf8'));
const flat = new Map();

function isToken(node) {
  return node !== null && typeof node === 'object' && !Array.isArray(node) && '$value' in node;
}

function groupType(node) {
  return node && typeof node === 'object' && !Array.isArray(node) && typeof node.$type === 'string'
    ? node.$type
    : null;
}

function getNode(path) {
  return path.split('.').reduce((node, part) => (node == null ? undefined : node[part]), source);
}

function resolveAlias(value, seen = new Set()) {
  if (typeof value !== 'string') return value;
  const match = /^\{([^}]+)\}$/.exec(value);
  if (!match) return value;
  const ref = match[1];
  if (seen.has(ref)) throw new Error(`Circular token alias: ${[...seen, ref].join(' -> ')}`);
  const node = getNode(ref);
  if (!node || !isToken(node)) throw new Error(`Unknown token alias: ${ref}`);
  return resolveAlias(node.$value, new Set([...seen, ref]));
}

function fontFamily(value) {
  const families = Array.isArray(value) ? value : [String(value)];
  return families
    .map((family) =>
      /^[a-zA-Z-]+$/.test(family) || /^(system-ui|sans-serif|serif|monospace)$/.test(family)
        ? family
        : `"${family}"`,
    )
    .join(', ');
}

function cubicBezier(value) {
  return `cubic-bezier(${value.join(', ')})`;
}

function cssValue(type, value) {
  if (type === 'fontFamily') return fontFamily(value);
  if (type === 'cubicBezier' && Array.isArray(value)) return cubicBezier(value);
  if (type === 'number' && typeof value === 'number') return String(value);
  if (typeof value === 'number') return String(value);
  return String(value);
}

function walk(node, path = [], inheritedType = null) {
  if (node === null || typeof node !== 'object' || Array.isArray(node)) return;
  const type = groupType(node) ?? inheritedType;
  for (const [key, value] of Object.entries(node)) {
    if (key.startsWith('$')) continue;
    const nextPath = [...path, key];
    if (isToken(value)) {
      flat.set(nextPath.join('.'), {
        type: value.$type ?? type,
        value: type === 'typography' ? value.$value : resolveAlias(value.$value),
      });
      continue;
    }
    walk(value, nextPath, type);
  }
}

walk(source);

const lines = [];
lines.push('/* AUTO-GENERATED from design/tokens.json by packages/design-tokens/scripts/generate-tokens.mjs.');
lines.push(' * Do not edit by hand. Change design/tokens.json and run `pnpm --filter @berrydisco/design-tokens build`.');
lines.push(` * tokens.json version: ${source.$version ?? 'unknown'} · theme: ${source.$theme ?? 'unknown'} */`);
lines.push(':root {');

function emit(name, value) {
  lines.push(`  --${name}: ${value};`);
}

for (const [path, token] of flat) {
  const { type, value } = token;
  if (type === 'typography') {
    const entry = value;
    const familyToken = entry.fontFamily === 'numeric' ? source.font?.numeric?.$value : source.font?.sans?.$value;
    const family = fontFamily(familyToken ?? 'system-ui');
    const name = path.split('.').slice(1).join('-');
    emit(
      `type-${name}`,
      `${entry.fontWeight} ${entry.fontSize}/${entry.lineHeight} ${family}`,
    );
    emit(`typography-${name}-font-family`, family);
    emit(`typography-${name}-font-size`, entry.fontSize);
    emit(`typography-${name}-line-height`, entry.lineHeight);
    emit(`typography-${name}-font-weight`, String(entry.fontWeight));
    emit(`typography-${name}-letter-spacing`, entry.letterSpacing);
    if (entry.textCase) emit(`typography-${name}-text-case`, entry.textCase);
    else emit(`typography-${name}-text-case`, 'none');
    continue;
  }
  emit(path.split('.').join('-'), cssValue(type, value));
}

lines.push('}');
lines.push('');

// Typography utilities. The only place a type style may be composed is here, from
// the typography composite tokens; components use `.t-*` and never restate a size.
for (const [path, token] of flat) {
  const { type, value } = token;
  if (type !== 'typography') continue;
  const name = path.split('.').slice(1).join('-');
  const entry = value;
  lines.push(`.t-${name} {`);
  lines.push(`  font-family: var(--typography-${name}-font-family);`);
  lines.push(`  font-size: var(--typography-${name}-font-size);`);
  lines.push(`  line-height: var(--typography-${name}-line-height);`);
  lines.push(`  font-weight: var(--typography-${name}-font-weight);`);
  lines.push(`  letter-spacing: var(--typography-${name}-letter-spacing);`);
  if (entry.textCase === 'uppercase') lines.push(`  text-transform: uppercase;`);
  if (entry.fontFamily === 'numeric') lines.push(`  font-variant-numeric: tabular-nums;`);
  lines.push('}');
  lines.push('');
}

const reduced = source['motion']?.['reduced-motion']?.override?.$value;
if (reduced) {
  lines.push('@media (prefers-reduced-motion: reduce) {');
  lines.push('  :root {');
  for (const key of ['instant', 'fast', 'base', 'slow']) {
    if (source.motion?.duration?.[key]) lines.push(`    --motion-duration-${key}: ${reduced};`);
  }
  lines.push('  }');
  lines.push('}');
  lines.push('');
}

const flatObject = {};
for (const [path, token] of flat) {
  flatObject[path] = token.value;
}

mkdirSync(outDir, { recursive: true });
writeFileSync(cssPath, `${lines.join('\n')}\n`);
writeFileSync(jsonPath, `${JSON.stringify(flatObject, null, 2)}\n`);
process.stdout.write(`tokens: ${flat.size} values -> ${cssPath}\n`);
process.stdout.write(`tokens: ${flat.size} values -> ${jsonPath}\n`);

// --- React Native -----------------------------------------------------------
// Emitted from the same `flat` map as the CSS, so the desktop and the Android client cannot
// drift. See docs/adr/0009-design-token-pipeline.md and docs/adr/0018-react-native-client.md.

/**
 * Builds apps/mobile/src/design/tokens.g.ts: one exported constant per token group, typed as
 * `as const`, plus the `typography` composites resolved to React Native units.
 *
 * Determinism: output depends only on design/tokens.json — no timestamps, no hostnames, no
 * randomness — so `git diff` after a second run is empty.
 */
function buildTsTokens() {
  const identifier = /^[A-Za-z_$][A-Za-z0-9_$]*$/;
  const camel = (segment) => {
    const words = segment.split(/[^a-zA-Z0-9]+/).filter(Boolean);
    if (words.length === 0) throw new Error(`Token segment has no identifier characters: ${segment}`);
    return words
      .map((word, index) => (index === 0 ? word : word[0].toUpperCase() + word.slice(1)))
      .join('');
  };
  const key = (segment) => (/^\d+$/.test(segment) ? segment : camel(segment));

  /** A React Native-friendly literal for one resolved token value. */
  function literal(type, value) {
    switch (type) {
      case 'dimension':
      case 'duration':
        return String(Number.parseFloat(String(value)));
      case 'number':
        return String(value);
      case 'color':
      case 'shadow':
      case 'string':
        return JSON.stringify(String(value));
      case 'cubicBezier':
        return `[${value.map((n) => String(n)).join(', ')}]`;
      case 'fontFamily':
        return `[${value.map((family) => JSON.stringify(family)).join(', ')}]`;
      default:
        throw new Error(`No React Native mapping for token type ${type}`);
    }
  }

  const groups = new Map();
  for (const [path, token] of flat) {
    const [group, ...rest] = path.split('.');
    if (!groups.has(group)) groups.set(group, []);
    groups.get(group).push({ path, rest, ...token });
  }

  const out = [];
  out.push('// GENERATED FILE — DO NOT EDIT.');
  out.push('//');
  out.push('// Produced from design/tokens.json by');
  out.push('// packages/design-tokens/scripts/generate-tokens.mjs (ADR-0009). Regenerate with:');
  out.push('//');
  out.push('//   pnpm tokens');
  out.push('//');
  out.push(`// tokens.json version: ${source.$version ?? 'unknown'} · theme: ${source.$theme ?? 'unknown'}`);
  out.push('//');
  out.push('// No other file in apps/mobile may declare a colour, spacing, radius or duration.');
  out.push('// Dimensions are dp and durations are milliseconds, the units React Native uses.');
  out.push('');
  out.push(`export const tokenVersion = ${JSON.stringify(source.$version ?? 'unknown')};`);
  out.push(`export const themeName = ${JSON.stringify(source.$theme ?? 'unknown')};`);
  out.push('');

  // Recursive emitter for one group: nested objects, camelCase keys, numeric keys for scales.
  function emitTree(node, depth, seen) {
    const pad = '  '.repeat(depth);
    const entries = Object.entries(node);
    entries.forEach(([name, child], index) => {
      const comma = index === entries.length - 1 ? '' : ',';
      const printed = identifier.test(name) ? name : JSON.stringify(name);
      if (child && typeof child === 'object' && !Array.isArray(child) && '$literal' in child) {
        out.push(`${pad}${printed}: ${child.$literal}${comma}`);
        return;
      }
      out.push(`${pad}${printed}: {`);
      emitTree(child, depth + 1, seen);
      out.push(`${pad}}${comma}`);
    });
  }

  for (const [group, members] of groups) {
    // `typography` is a composite group, emitted separately below so it can be resolved to
    // React Native units (dp, ms, a fontWeight string) instead of raw CSS strings.
    if (group === 'typography') continue;
    const tree = {};
    for (const member of members) {
      let node = tree;
      for (const segment of member.rest.slice(0, -1)) {
        const child = key(segment);
        if (!node[child]) node[child] = {};
        node = node[child];
      }
      node[key(member.rest[member.rest.length - 1])] = { $literal: literal(member.type, member.value) };
    }
    out.push(`/** \`${group}\` tokens. */`);
    out.push(`export const ${camel(group)} = {`);
    emitTree(tree, 1, new Set());
    out.push('} as const;');
    out.push('');
  }

  // Typography is a composite: RN needs numbers (dp, ms) and a fontWeight string, and the
  // letterSpacing token is authored in em, so it is resolved against the type size here.
  const typography = [...flat].filter(([path]) => path.startsWith('typography.'));
  out.push('/** Type composites, resolved to React Native units. */');
  out.push('export const typography = {');
  for (const [path, token] of typography) {
    const name = path.split('.').slice(1).map(key).join('');
    const entry = token.value;
    const fontSize = Number.parseFloat(entry.fontSize);
    const lineHeight = Number.parseFloat(entry.lineHeight);
    const tracking = String(entry.letterSpacing ?? '0em');
    const letterSpacing = tracking.endsWith('em')
      ? Number.parseFloat(tracking) * fontSize
      : Number.parseFloat(tracking);
    const fields = [
      `fontFamily: ${JSON.stringify(entry.fontFamily)}`,
      `fontSize: ${fontSize}`,
      `lineHeight: ${lineHeight}`,
      `fontWeight: ${JSON.stringify(String(entry.fontWeight))}`,
      `letterSpacing: ${Number(letterSpacing.toFixed(4))}`,
    ];
    if (entry.textCase) fields.push(`textCase: ${JSON.stringify(entry.textCase)}`);
    if (entry.fontFamily === 'numeric') fields.push('tabular: true');
    out.push(`  ${name}: { ${fields.join(', ')} },`);
  }
  out.push('} as const;');
  out.push('');
  out.push('export type Typography = typeof typography;');
  out.push('export type TypographyName = keyof Typography;');
  out.push('');
  return out.join('\n');
}

const tsTokens = buildTsTokens();
mkdirSync(tsDir, { recursive: true });
writeFileSync(tsPath, tsTokens);
process.stdout.write(`tokens: ${flat.size} values -> ${tsPath}\n`);

if (process.argv.includes('--watch')) {
  const { watch } = await import('node:fs');
  let timer = null;
  watch(sourcePath, () => {
    clearTimeout(timer);
    timer = setTimeout(() => {
      try {
        const child = process.spawn(process.execPath, [fileURLToPath(import.meta.url)], {
          stdio: 'inherit',
        });
        child.once('exit', () => process.stdout.write('tokens: rebuilt\n'));
      } catch (error) {
        process.stderr.write(`tokens: rebuild failed: ${String(error)}\n`);
      }
    }, 120);
  });
  process.stdout.write('tokens: watching design/tokens.json\n');
}
