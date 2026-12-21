/**
 * DOC-A1, DOC-A2, DOC-A3 — the 2026-12-20 audit's OBSERVABILITY contract checks.
 *
 * `docs/ops/OBSERVABILITY.md` §3 is the log-event contract: a closed enum in
 * `packages/contracts`, one emitter per listed name. The 2026-12-20 audit found 14 of 15
 * documented events emitted by nothing and no enum, a k8s snippet that polled the
 * bearer-protected readiness route, and a §4 sentence claiming IPs were debug-only while
 * `http.request` carries `ip` at info. These assertions read the documents and the source
 * tree only (no Postgres, no network), so the next drift fails a test instead of a reader.
 */
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

const root = resolve(fileURLToPath(new URL('../', import.meta.url)));
const read = (path: string): string => readFileSync(join(root, path), 'utf8');

function sourceFiles(dir: string): string[] {
  const out: string[] = [];
  for (const entry of readdirSync(join(root, dir), { withFileTypes: true })) {
    const path = `${dir}/${entry.name}`;
    if (entry.isDirectory()) out.push(...sourceFiles(path));
    else if (entry.name.endsWith('.ts') && !entry.name.endsWith('.test.ts')) out.push(path);
  }
  return out;
}

const observability = read('docs/ops/OBSERVABILITY.md');
const eventsSection = /## 3\. Events[\s\S]*?(?=\n## )/.exec(observability)?.[0] ?? '';
const documented = [...eventsSection.matchAll(/^\| `([a-z_.]+)` \| \d+/gm)].map(
  (match) => match[1]!,
);
const source = [...sourceFiles('apps/api/src'), ...sourceFiles('apps/worker/src')]
  .map((path) => read(path))
  .join('\n');
const emitted = [...source.matchAll(/event:\s*'([a-z_.]+)'/g)].map((match) => match[1]!);
const enumPath = 'packages/contracts/src/log-events.ts';

describe('docs truth: OBSERVABILITY §3 event contract (DOC-A1)', () => {
  it('finds the §3 table with all fifteen documented events', () => {
    expect(documented).toHaveLength(15);
    expect(documented).toContain('http.request');
    expect(documented).toContain('config.invalid');
  });

  it('declares the closed LogEvent enum in packages/contracts with the documented names', () => {
    expect(existsSync(join(root, enumPath)), `${enumPath} does not exist`).toBe(true);
    const enumSource = existsSync(join(root, enumPath)) ? read(enumPath) : '';
    const body = /export const LOG_EVENTS = \[([\s\S]*?)\] as const/.exec(enumSource)?.[1] ?? '';
    const declared = [...body.matchAll(/'([a-z_.]+)'/g)].map((match) => match[1]!);
    expect([...declared].sort()).toEqual([...documented].sort());
    expect(enumSource).toContain('export type LogEvent');
  });

  it('emits every documented event from non-test source', () => {
    expect(documented.filter((name) => !emitted.includes(name))).toEqual([]);
  });

  it('documents every event literal emitted from non-test source', () => {
    expect([...new Set(emitted)].filter((name) => !documented.includes(name))).toEqual([]);
  });

  it('does not claim the existing ADR is missing from the tree', () => {
    expect(observability).not.toMatch(/missing\s*\n>\s*from this tree/);
    expect(observability).toContain('0011-observability-and-backups.md');
  });
});

describe('docs truth: OBSERVABILITY §5 Kubernetes probe snippet (DOC-A2)', () => {
  const snippet = /```yaml\n([\s\S]*?)```/.exec(observability)?.[1] ?? '';

  it('probes liveness on the unauthenticated health route and never readiness', () => {
    expect(snippet).toContain('livenessProbe');
    expect(snippet).toMatch(/livenessProbe:[^\n]*path: \/api\/v1\/health\b/);
    // Readiness requires a bearer token; an httpGet probe cannot supply one, and the document
    // itself says readiness is polled by an operator or a script, not a container probe.
    expect(snippet).not.toContain('/api/v1/health/ready');
    expect(snippet).not.toContain('readinessProbe');
  });
});

describe('docs truth: OBSERVABILITY §4 IP logging truth (DOC-A3)', () => {
  const levelsSection = /## 4\. Levels[\s\S]*?(?=\n## )/.exec(observability)?.[0] ?? '';

  it('states the real IP and rotation facts instead of "IPs are debug-only"', () => {
    expect(levelsSection).not.toContain('IPs and absolute file paths are debug-only');
    expect(levelsSection).toMatch(/absolute file paths? (?:stay |are )?debug-only/i);
    expect(levelsSection).toContain('http.request');
    expect(levelsSection).toMatch(/auth\.login\./);
    expect(levelsSection).toMatch(/10 MB/);
    expect(levelsSection).toMatch(/json-file/);
  });
});
