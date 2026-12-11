#!/usr/bin/env node
/**
 * Mermaid fence check (A22): every ```mermaid block in the Markdown docs must be closed and
 * non-empty. Rendering (the `mermaid` CLI) is intentionally not required here: GitHub renders
 * fences itself, and this gate's job is to catch the structural defect a renderer would
 * reject — an unterminated or empty diagram — on the host that runs `pnpm docs:check`'s
 * neighbours. Usage: `node scripts/check-mermaid.mjs [file|dir ...]` (default: docs/).
 */
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';

const roots = process.argv.slice(2).length > 0 ? process.argv.slice(2) : ['docs'];
const problems = [];

function markdownFiles(path) {
  const stat = statSync(path);
  if (stat.isFile()) return path.endsWith('.md') ? [path] : [];
  return readdirSync(path, { withFileTypes: true }).flatMap((entry) =>
    markdownFiles(join(path, entry.name)),
  );
}

for (const root of roots) {
  for (const file of markdownFiles(root)) {
    const lines = readFileSync(file, 'utf8').split('\n');
    let openAt = null;
    let bodyLines = 0;
    lines.forEach((line, index) => {
      const fence = line.match(/^(```+)\s*(mermaid)?\s*$/);
      if (!fence) {
        if (openAt !== null) bodyLines += 1;
        return;
      }
      if (openAt === null && fence[2] === 'mermaid') {
        openAt = index + 1;
        bodyLines = 0;
      } else if (openAt !== null) {
        if (bodyLines === 0) problems.push(`${file}:${openAt}: empty mermaid block`);
        openAt = null;
      }
    });
    if (openAt !== null) problems.push(`${file}:${openAt}: unclosed mermaid block`);
  }
}

if (problems.length > 0) {
  console.error(`Mermaid check failed (${problems.length}):`);
  for (const problem of problems) console.error(`  - ${problem}`);
  process.exit(1);
}
console.log('Mermaid check passed: every mermaid fence is closed and non-empty.');
