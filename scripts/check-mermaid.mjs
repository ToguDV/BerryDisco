#!/usr/bin/env node
/**
 * Mermaid check (A22): every ```mermaid block in the Markdown docs must be closed and
 * non-empty, and with `--render` every block must also render through the pinned
 * `mmdc` CLI (`@mermaid-js/mermaid-cli`, resolved with `npx`), exiting non-zero on the
 * first render error. The fence check runs anywhere; rendering needs network access for
 * the one-time `npx` fetch (and a Chromium for puppeteer), so CI's docs job runs it and
 * local `pnpm docs:check` neighbours do not have to.
 * Usage: `node scripts/check-mermaid.mjs [--render] [file|dir ...]` (default: docs/).
 */
import { spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const argv = process.argv.slice(2);
const render = argv.includes('--render');
const roots = argv.filter((arg) => arg !== '--render');
if (roots.length === 0) roots.push('docs');
const MMDC_PACKAGE = '@mermaid-js/mermaid-cli@11.12.0';
const problems = [];
/** Rendered blocks: `{file, line, source}` per closed, non-empty fence. */
const blocks = [];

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
    let body = [];
    lines.forEach((line, index) => {
      const fence = line.match(/^(```+)\s*(mermaid)?\s*$/);
      if (!fence) {
        if (openAt !== null) body.push(line);
        return;
      }
      if (openAt === null && fence[2] === 'mermaid') {
        openAt = index + 1;
        body = [];
      } else if (openAt !== null) {
        if (body.join('\n').trim() === '') problems.push(`${file}:${openAt}: empty mermaid block`);
        else blocks.push({ file, line: openAt, source: body.join('\n') });
        openAt = null;
        body = [];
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

if (render) {
  const dir = mkdtempSync(join(tmpdir(), 'berrydisco-mermaid-'));
  // CI runners cannot set up Chromium's setuid sandbox (the docs job failed with
  // "No usable sandbox!" on every diagram), so puppeteer launches with
  // --no-sandbox there too. Local runs pass the same config harmlessly.
  const puppeteerConfig = join(dir, 'puppeteer-config.json');
  writeFileSync(puppeteerConfig, JSON.stringify({ args: ['--no-sandbox', '--disable-setuid-sandbox'] }));
  try {
    blocks.forEach((block, index) => {
      const input = join(dir, `diagram-${index}.mmd`);
      const output = join(dir, `diagram-${index}.svg`);
      writeFileSync(input, block.source);
      const result = spawnSync(
        'npx',
        ['-y', MMDC_PACKAGE, '-i', input, '-o', output, '-p', puppeteerConfig],
        {
          encoding: 'utf8',
          timeout: 180_000,
        },
      );
      if (result.status !== 0) {
        problems.push(
          `${block.file}:${block.line}: mmdc failed to render: ${(result.stderr || result.stdout || '').trim().slice(0, 500)}`,
        );
      }
    });
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
  if (problems.length > 0) {
    console.error(`Mermaid rendering failed (${problems.length}):`);
    for (const problem of problems) console.error(`  - ${problem}`);
    process.exit(1);
  }
  console.log(`Mermaid rendering passed: ${blocks.length} block(s) rendered with ${MMDC_PACKAGE}.`);
} else {
  console.log('Mermaid check passed: every mermaid fence is closed and non-empty.');
}
