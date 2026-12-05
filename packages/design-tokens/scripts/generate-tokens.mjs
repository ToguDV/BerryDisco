#!/usr/bin/env node
/**
 * Generates the client token artefacts from design/tokens.json.
 *
 * Output:
 *   packages/design-tokens/dist/tokens.css     CSS custom properties + type utilities (desktop)
 *   packages/design-tokens/dist/tokens.json    flat resolved values for non-CSS consumers
 *   apps/mobile/lib/design/tokens.g.dart       Dart constants + BerryTokens ThemeExtension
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
const dartDir = resolve(root, 'apps/mobile/lib/design');
const dartPath = join(dartDir, 'tokens.g.dart');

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

// --- Dart -------------------------------------------------------------------
// Emitted from the same `flat` map as the CSS, so the two clients cannot drift.
// See docs/adr/0009-design-token-pipeline.md and docs/adr/0016-dart-client-generation.md.

/**
 * Builds apps/mobile/lib/design/tokens.g.dart: one constant class per token group
 * plus a BerryTokens ThemeExtension that forwards every value, so a widget can use
 * `context.tokens.textSecondary` instead of importing a second source of truth.
 *
 * Determinism: output depends only on design/tokens.json — no timestamps, no
 * hostnames, no randomness — so `git diff` after a second run is empty.
 */
function buildDartTokens() {
  const dartKeywords = new Set([
    'abstract', 'as', 'assert', 'async', 'await', 'break', 'case', 'catch', 'class', 'const',
    'continue', 'covariant', 'default', 'deferred', 'do', 'dynamic', 'else', 'enum', 'export',
    'extends', 'extension', 'external', 'factory', 'false', 'final', 'finally', 'for', 'function',
    'get', 'hide', 'if', 'implements', 'import', 'in', 'interface', 'is', 'late', 'library', 'mixin',
    'new', 'null', 'on', 'operator', 'part', 'required', 'rethrow', 'return', 'sealed', 'set', 'show',
    'static', 'super', 'switch', 'sync', 'this', 'throw', 'true', 'try', 'typedef', 'var', 'void',
    'when', 'while', 'with', 'yield',
  ]);

  const words = (segment) => segment.split(/[^a-zA-Z0-9]+/).filter(Boolean);

  function camel(segments) {
    const parts = segments.flatMap(words);
    if (parts.length === 0) throw new Error(`Token path has no words: ${segments.join('.')}`);
    const name = parts
      .map((part, index) =>
        index === 0 ? part[0].toLowerCase() + part.slice(1) : part[0].toUpperCase() + part.slice(1),
      )
      .join('');
    if (dartKeywords.has(name)) return `${name}Token`;
    return name;
  }

  function pascal(segment) {
    return segment
      .split(/[^a-zA-Z0-9]+/)
      .filter(Boolean)
      .map((part) => part[0].toUpperCase() + part.slice(1))
      .join('');
  }

  const round = (value) => Number(Number(value).toFixed(4));
  const num = (value) => String(round(value));
  const px = (value) => {
    const match = /^(-?\d+(?:\.\d+)?)px$/.exec(String(value));
    if (!match) throw new Error(`Expected a px dimension, got: ${value}`);
    return round(Number(match[1]));
  };

  function colorLiteral(value) {
    const text = String(value).trim();
    if (text === 'transparent') return 'Color(0x00000000)';
    const hex = /^#([0-9a-fA-F]{6})$/.exec(text);
    if (hex) return `Color(0xFF${hex[1].toUpperCase()})`;
    const rgba = /^rgba\(\s*(\d+)\s*,\s*(\d+)\s*,\s*(\d+)\s*,\s*([\d.]+)\s*\)$/.exec(text);
    if (!rgba) throw new Error(`Unsupported colour token: ${value}`);
    const alpha = Math.round(Number(rgba[4]) * 255)
      .toString(16)
      .padStart(2, '0')
      .toUpperCase();
    const rgb = [rgba[1], rgba[2], rgba[3]]
      .map((channel) => Number(channel).toString(16).padStart(2, '0'))
      .join('')
      .toUpperCase();
    return `Color(0x${alpha}${rgb})`;
  }

  function shadowLiteral(value) {
    const match =
      /^(-?[\d.]+)(?:px)?\s+(-?[\d.]+)px\s+([\d.]+)px\s+((?:rgba?\([^)]*\))|(?:#[0-9a-fA-F]{3,8}))$/.exec(
        String(value).trim(),
      );
    if (!match) throw new Error(`Unsupported shadow token: ${value}`);
    return `BoxShadow(color: ${colorLiteral(match[4])}, offset: Offset(${num(match[1])}, ${num(
      match[2],
    )}), blurRadius: ${num(match[3])})`;
  }

  function durationLiteral(value) {
    const match = /^(\d+(?:\.\d+)?)ms$/.exec(String(value));
    if (!match) throw new Error(`Expected a ms duration, got: ${value}`);
    const ms = Number(match[1]);
    if (ms === 0) return 'Duration.zero';
    if (Number.isInteger(ms)) return `Duration(milliseconds: ${ms})`;
    return `Duration(microseconds: ${Math.round(ms * 1000)})`;
  }

  const gutterKeywords = new Set([
    'system-ui',
    '-apple-system',
    'sans-serif',
    'serif',
    'monospace',
    'ui-sans-serif',
    'ui-monospace',
  ]);

  function textStyleLiteral(entry, owner) {
    const family = entry.fontFamily === 'numeric' ? 'numeric' : 'sans';
    const fontSize = px(entry.fontSize);
    const lineHeight = px(entry.lineHeight);
    const letterSpacing = /^(-?[\d.]+)em$/.exec(String(entry.letterSpacing));
    if (!letterSpacing) throw new Error(`Expected an em letterSpacing, got: ${entry.letterSpacing}`);
    const spacing = round(Number(letterSpacing[1]) * fontSize);
    const fields = [
      `fontFamily: BerryFont.${family}Primary`,
      `fontFamilyFallback: BerryFont.${family}Fallback`,
      `fontSize: ${num(fontSize)}`,
      `height: ${num(lineHeight / fontSize)}`,
      `fontWeight: FontWeight.w${entry.fontWeight}`,
      `letterSpacing: ${num(spacing)}`,
    ];
    return `TextStyle(${fields.join(', ')})`;
  }

  // group (first path segment) -> { className, members: [{ name, type, literal, doc }] }
  const groups = new Map();
  const getters = [];
  const takenGetters = new Map();

  for (const [path, token] of flat) {
    const segments = path.split('.');
    const group = segments[0];
    const remainder = segments.slice(1);
    const className = `Berry${group === 'z' ? 'ZIndex' : pascal(group)}`;
    if (!groups.has(className)) groups.set(className, { members: [] });
    const bucket = groups.get(className);

    let rest = remainder;
    if (group === 'font') {
      // A font stack becomes three members: the ordered list, its primary family and
      // the fallbacks Flutter accepts in TextStyle.fontFamilyFallback.
      const stack = Array.isArray(token.value) ? token.value : [String(token.value)];
      const families = stack.filter((family) => !gutterKeywords.has(String(family)));
      const name = camel(rest);
      const list = `<String>[${stack.map((family) => `'${String(family).replace(/'/g, "\\'")}'`).join(', ')}]`;
      bucket.members.push({
        name,
        type: 'List<String>',
        literal: list,
        doc: `Font stack for \`font.${remainder.join('.')}\`, in fallback order.`,
      });
      bucket.members.push({
        name: `${name}Primary`,
        type: 'String',
        literal: `'${String(families[0] ?? stack[0]).replace(/'/g, "\\'")}'`,
        doc: `Primary family of \`font.${remainder.join('.')}\`.`,
      });
      bucket.members.push({
        name: `${name}Fallback`,
        type: 'List<String>',
        literal: `<String>[${families
          .slice(1)
          .map((family) => `'${String(family).replace(/'/g, "\\'")}'`)
          .join(', ')}]`,
        doc: `Fallback families of \`font.${remainder.join('.')}\`.`,
      });
      for (const member of bucket.members.slice(-3)) {
        pushGetter(member, path);
      }
      continue;
    }

    if (rest.length === 1 && /^\d/.test(rest[0])) {
      // `space.4` and `shadow.1` are numeric keys; a Dart member cannot start with a
      // digit, and the group letter keeps `space.1` and `shadow.1` distinct.
      const prefix = { space: 's', shadow: 'elevation' }[group] ?? group;
      rest = [`${prefix}${rest[0]}`];
    }
    const name = camel(rest);
    const { type, value } = token;
    let dartType;
    let literal;
    if (type === 'color') {
      dartType = 'Color';
      literal = colorLiteral(value);
    } else if (type === 'dimension') {
      dartType = 'double';
      literal = num(px(value));
    } else if (type === 'duration') {
      dartType = 'Duration';
      literal = durationLiteral(value);
    } else if (type === 'cubicBezier') {
      dartType = 'Cubic';
      literal = `Cubic(${(Array.isArray(value) ? value : [value]).map(num).join(', ')})`;
    } else if (type === 'number') {
      dartType = 'double';
      literal = num(value);
    } else if (type === 'shadow') {
      dartType = 'BoxShadow';
      literal = shadowLiteral(value);
    } else if (type === 'string') {
      dartType = 'String';
      literal = `'${String(value).replace(/'/g, "\\'")}'`;
    } else if (type === 'typography') {
      dartType = 'TextStyle';
      literal = textStyleLiteral(value, className);
    } else {
      throw new Error(`Unsupported token type for Dart output: ${type} (${path})`);
    }
    const member = { name, type: dartType, literal, doc: `\`${path}\`.` };
    bucket.members.push(member);
    pushGetter(member, path);

    if (type === 'typography' && value.textCase) {
      if (String(value.textCase) !== 'uppercase') {
        throw new Error(`Unsupported textCase for Dart output: ${value.textCase} (${path})`);
      }
      const flag = {
        name: `${name}Uppercase`,
        type: 'bool',
        literal: 'true',
        doc: `\`${path}\` asks for uppercase; TextStyle cannot transform characters, so the widget applies it.`,
      };
      bucket.members.push(flag);
      pushGetter(flag, path);
    }
  }

  function pushGetter(member, path) {
    const previous = takenGetters.get(member.name);
    if (previous) {
      throw new Error(`Two tokens map to the same Dart member: ${previous} and ${path}`);
    }
    takenGetters.set(member.name, path);
    getters.push(member);
  }

  for (const [className, { members }] of groups) {
    const seen = new Set();
    for (const member of members) {
      if (seen.has(member.name)) {
        throw new Error(`Duplicate Dart member ${className}.${member.name}`);
      }
      seen.add(member.name);
    }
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
  out.push('');
  out.push("import 'package:material_ui/material_ui.dart';");
  out.push('');

  for (const [className, { members }] of groups) {
    out.push(`/// Tokens from the \`${className.replace(/^Berry/, '').toLowerCase()}\` group.`);
    out.push(`abstract final class ${className} {`);
    members.forEach((member, index) => {
      if (index > 0) out.push('');
      out.push(`  /// ${member.doc}`);
      out.push(`  static const ${member.type} ${member.name} = ${member.literal};`);
    });
    out.push('}');
    out.push('');
  }

  out.push('/// Every design token, as a theme extension.');
  out.push('///');
  out.push('/// The palette is dark-only before M3 (`design/tokens.json` `$theme: berry-dark`), so the');
  out.push('/// extension carries constants: [copyWith] and [lerp] return the instance they are');
  out.push('/// called on, and there is nothing to interpolate between.');
  out.push('///');
  out.push('/// Read it with `Theme.of(context).extension<BerryTokens>()!`, or `context.tokens`.');
  out.push('@immutable');
  out.push('final class BerryTokens extends ThemeExtension<BerryTokens> {');
  out.push('  /// Const constructor so the extension can be a single const instance per theme.');
  out.push('  const BerryTokens();');
  out.push('');
  out.push('  /// The only theme in v1.');
  out.push('  static const BerryTokens berryDark = BerryTokens();');
  out.push('');
  out.push('  @override');
  out.push('  BerryTokens copyWith() => this;');
  out.push('');
  out.push('  @override');
  out.push('  BerryTokens lerp(BerryTokens? other, double t) => other ?? this;');

  const ownerOf = new Map();
  for (const [className, { members }] of groups) {
    for (const member of members) ownerOf.set(member.name, className);
  }
  for (const member of getters) {
    out.push('');
    out.push(`  /// ${member.doc}`);
    out.push(`  ${member.type} get ${member.name} => ${ownerOf.get(member.name)}.${member.name};`);
  }
  out.push('}');
  out.push('');
  out.push('/// Convenience accessor used by every widget in this package.');
  out.push('extension BerryTokensContext on BuildContext {');
  out.push('  /// Design tokens for the current theme.');
  out.push('  BerryTokens get tokens => Theme.of(this).extension<BerryTokens>()!;');
  out.push('}');
  out.push('');
  return out.join('\n');
}

const dartTokens = buildDartTokens();
mkdirSync(dartDir, { recursive: true });
writeFileSync(dartPath, dartTokens);
process.stdout.write(`tokens: ${flat.size} values -> ${dartPath}\n`);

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
