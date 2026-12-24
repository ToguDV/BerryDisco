#!/usr/bin/env node
/**
 * Generates the client token artefacts from design/tokens.json.
 *
 * Output:
 *   packages/design-tokens/dist/tokens.css     CSS custom properties + type utilities (desktop)
 *   packages/design-tokens/dist/tokens.json    flat resolved values for non-CSS consumers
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
    const familyKey = typeof entry.fontFamily === 'string' ? entry.fontFamily : 'ui';
    const familyToken =
      source.font?.[familyKey]?.$value ?? source.font?.ui?.$value ?? source.font?.sans?.$value;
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
  for (const key of Object.keys(source.motion?.duration ?? {})) {
    lines.push(`    --motion-duration-${key}: ${reduced};`);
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
