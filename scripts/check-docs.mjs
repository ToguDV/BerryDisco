#!/usr/bin/env node
/**
 * Documentation integrity check.
 *
 * Verifies, without any dependency:
 *   1. every relative markdown link resolves to a file that exists;
 *   2. every intra-document anchor (#heading) exists in the target file;
 *   3. every ADR file is listed in docs/adr/README.md and in docs/ARCHITECTURE.md §13;
 *   4. every spec document declares a status line.
 *
 * Usage: node scripts/check-docs.mjs [--quiet]
 * Exit code 1 on any failure, so it can be used as a CI gate.
 */

import { readFileSync, readdirSync, statSync, existsSync } from 'node:fs';
import { join, dirname, relative, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const QUIET = process.argv.includes('--quiet');
const failures = [];
const warnings = [];
const skipDirs = new Set(['node_modules', '.git', 'dist', 'build', '.turbo', 'data']);

/** @param {string} dir */
function walk(dir) {
  const out = [];
  for (const entry of readdirSync(dir)) {
    if (entry.startsWith('.') && entry !== '.env.example') continue;
    if (skipDirs.has(entry)) continue;
    const full = join(dir, entry);
    const st = statSync(full);
    if (st.isDirectory()) out.push(...walk(full));
    else if (entry.endsWith('.md')) out.push(full);
  }
  return out;
}

/** GitHub-style heading slug. */
function slug(heading) {
  return heading
    .toLowerCase()
    .replace(/[`*_~]/g, '')
    .replace(/\[([^\]]*)\]\([^)]*\)/g, '$1')
    .replace(/[^\p{L}\p{N}\s-]/gu, '')
    .trim()
    .replace(/\s+/g, '-');
}

/** @param {string} file */
function headingsOf(file) {
  const text = readFileSync(file, 'utf8');
  const slugs = new Set();
  let inFence = false;
  for (const line of text.split('\n')) {
    if (/^\s*(```|~~~)/.test(line)) { inFence = !inFence; continue; }
    if (inFence) continue;
    const m = /^(#{1,6})\s+(.*)$/.exec(line);
    if (m) slugs.add(slug(m[2]));
  }
  return slugs;
}

const files = walk(ROOT);
const known = new Set(files.map((f) => relative(ROOT, f).split(sep).join('/')));

// --- 1 & 2: links and anchors ------------------------------------------------
let linkCount = 0;
for (const file of files) {
  const text = readFileSync(file, 'utf8');
  const relFile = relative(ROOT, file).split(sep).join('/');
  let inFence = false;
  const lines = text.split('\n');

  lines.forEach((line, i) => {
    if (/^\s*(```|~~~)/.test(line)) { inFence = !inFence; return; }
    if (inFence) return;

    // Markdown inline links, excluding images and absolute URLs.
    const re = /(?<!!)\[([^\]]*)\]\(([^)\s]+)(?:\s+"[^"]*")?\)/g;
    let m;
    while ((m = re.exec(line)) !== null) {
      const target = m[2];
      if (/^(https?:|mailto:|tel:|data:)/i.test(target)) continue;
      linkCount++;
      const [pathPart, anchor] = target.split('#');
      const lineNo = i + 1;

      if (pathPart === '') {
        if (anchor && !headingsOf(file).has(anchor)) {
          failures.push(`${relFile}:${lineNo} missing anchor "#${anchor}" in same file`);
        }
        continue;
      }

      const abs = resolve(dirname(file), decodeURIComponent(pathPart));
      if (!existsSync(abs)) {
        failures.push(`${relFile}:${lineNo} broken link → ${pathPart}`);
        continue;
      }
      if (anchor && abs.endsWith('.md')) {
        if (!headingsOf(abs).has(anchor)) {
          failures.push(`${relFile}:${lineNo} missing anchor "#${anchor}" in ${pathPart}`);
        }
      }
    }

    // Reference-style link definitions are validated too.
    const ref = /^\s{0,3}\[[^\]]+\]:\s*(\S+)/.exec(line);
    if (ref) {
      const target = ref[1];
      if (/^(https?:|mailto:)/i.test(target)) return;
      linkCount++;
      const p = target.split('#')[0];
      if (p && !existsSync(resolve(dirname(file), p))) {
        failures.push(`${relFile}:${i + 1} broken reference link → ${p}`);
      }
    }
  });
}

// --- 3: ADR index consistency ------------------------------------------------
const adrDir = join(ROOT, 'docs/adr');
const adrFiles = readdirSync(adrDir).filter((f) => /^\d{4}-.*\.md$/.test(f) && !f.startsWith('0000-'));
const adrIndex = readFileSync(join(adrDir, 'README.md'), 'utf8');
const arch = readFileSync(join(ROOT, 'docs/ARCHITECTURE.md'), 'utf8');

for (const f of adrFiles) {
  const n = f.slice(0, 4);
  if (!adrIndex.includes(`${n}-`) && !adrIndex.includes(`(${f})`)) {
    failures.push(`docs/adr/README.md does not list ADR ${f}`);
  }
  if (!arch.includes(`${n}-`)) {
    failures.push(`docs/ARCHITECTURE.md §13 does not reference ADR ${f}`);
  }
}

// --- 4: status lines on specs ----------------------------------------------
const specs = [
  'docs/ARCHITECTURE.md',
  'docs/SECURITY.md',
  'docs/api/API.md',
  'docs/qa/TESTING.md',
  'docs/product/PRODUCT_SPEC.md',
  'docs/product/ROADMAP.md',
  'design/DESIGN.md',
  'design/DESIGN_SYSTEM.md',
  'docs/ops/DEPLOYMENT.md',
  'docs/ops/CI_CD.md',
  'docs/ops/OBSERVABILITY.md',
  'docs/ops/RUNBOOK.md',
];
for (const spec of specs) {
  const abs = join(ROOT, spec);
  if (!existsSync(abs)) {
    warnings.push(`${spec} not written yet`);
    continue;
  }
  const head = readFileSync(abs, 'utf8').split('\n').slice(0, 12).join('\n');
  if (!/status[:\s]/i.test(head) && !/^>\s*\*\*Status/m.test(head)) {
    warnings.push(`${spec} has no status line in its first 12 lines`);
  }
}

// --- report -----------------------------------------------------------------
if (!QUIET) {
  console.log(`Docs check: ${files.length} markdown files, ${linkCount} internal links`);
  for (const w of warnings) console.log(`  warn  ${w}`);
}
if (failures.length) {
  console.error(`\n${failures.length} failure(s):`);
  for (const f of failures) console.error(`  fail  ${f}`);
  process.exit(1);
}
if (!QUIET) console.log(`OK — ${warnings.length} warning(s), 0 broken links.`);
