/**
 * SECURITY §7.5 `Limits and timeouts`: the HTTP timeouts the document promises must
 * actually be installed on the Fastify/Node server the API builds, and the table
 * must state the values that are installed.
 *
 * Fastify's defaults are not the documented ones: `headersTimeout` stays Node's
 * 60 s Slowloris bound and `requestTimeout` is `0` (no request deadline at all)
 * unless `buildApp` sets them. This test builds the real app through the harness
 * and reads the values off the server instance, then compares them with §7.5.
 */
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createHarness, type Harness } from '../helpers.js';

const repoRoot = resolve(fileURLToPath(new URL('../../../../', import.meta.url)));

function section75(): string {
  const security = readFileSync(resolve(repoRoot, 'docs/SECURITY.md'), 'utf8');
  const start = security.indexOf('### 7.5');
  const end = security.indexOf('### 7.6', start);
  expect(start).toBeGreaterThan(-1);
  expect(end).toBeGreaterThan(start);
  return security.slice(start, end);
}

/** The Value column of a §7.5 table row named in its first column. */
function documentedValue(name: string): string {
  const row = new RegExp(`^\\|[^|]*\`${name}\`[^|]*\\|([^|]*)\\|`, 'm').exec(section75());
  expect(row, `SECURITY §7.5 has no \`${name}\` row`).not.toBeNull();
  return (row?.[1] ?? '').trim();
}

/** The first duration in a §7.5 Value column, in milliseconds. */
function documentedMs(name: string): number {
  const value = documentedValue(name);
  const match = /(\d+)\s*(ms|s)\b/.exec(value);
  expect(match, `SECURITY §7.5 \`${name}\` states no duration: ${value}`).not.toBeNull();
  const amount = Number(match?.[1]);
  return match?.[2] === 'ms' ? amount : amount * 1000;
}

let h: Harness;

beforeAll(async () => {
  h = await createHarness();
});

afterAll(async () => {
  await h.close();
});

describe('SECURITY §7.5 HTTP timeouts on the built app', () => {
  it('installs the documented headers, request, keep-alive and plugin timeouts', () => {
    expect(h.app.server.headersTimeout).toBe(10_000);
    expect(h.app.server.requestTimeout).toBe(30_000);
    expect(h.app.server.keepAliveTimeout).toBe(72_000);
    expect(h.app.initialConfig.pluginTimeout).toBe(10_000);
  });

  it('pins SECURITY §7.5 to the values the server actually has installed', () => {
    expect(documentedMs('headersTimeout')).toBe(h.app.server.headersTimeout);
    expect(documentedMs('requestTimeout')).toBe(h.app.server.requestTimeout);
    expect(documentedMs('keepAliveTimeout')).toBe(h.app.server.keepAliveTimeout);
    expect(documentedMs('pluginTimeout')).toBe(h.app.initialConfig.pluginTimeout);
    // Node enforces `requestTimeout` per server, not per route; the table must not
    // promise a longer deadline it cannot install.
    expect(documentedValue('requestTimeout')).not.toMatch(/\b120\s*s\b/);
  });
});
