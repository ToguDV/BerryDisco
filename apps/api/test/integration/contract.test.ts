import { readFileSync } from 'node:fs';
import { parse } from 'yaml';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createHarness, type Harness } from '../helpers.js';

interface Spec {
  paths: Record<string, Record<string, unknown>>;
}

const METHODS = new Set(['get', 'put', 'post', 'delete', 'patch', 'head', 'options']);

function normalisePath(path: string): string {
  return path.replace(/:([A-Za-z0-9_]+)/g, '{$1}');
}

describe('contract coverage', () => {
  let h: Harness;
  beforeAll(async () => {
    h = await createHarness();
  });
  afterAll(async () => {
    await h.close();
  });

  it('registers exactly the operations declared in openapi.yaml', () => {
    const spec = parse(
      readFileSync(new URL('../../../../docs/api/openapi.yaml', import.meta.url), 'utf8'),
    ) as Spec;
    const declared = new Set<string>();
    for (const [path, operations] of Object.entries(spec.paths)) {
      for (const method of Object.keys(operations)) {
        if (!METHODS.has(method)) continue;
        // Fastify generates HEAD from GET automatically; it is still part of
        // the contract and is asserted separately by the streaming test.
        if (method === 'head') continue;
        declared.add(`${method.toUpperCase()} ${path}`);
      }
    }
    const registered = new Set(
      h.app.berryRoutes
        .filter((route) => route.url.startsWith('/api/v1'))
        .map(
          (route) =>
            `${route.method} ${normalisePath(route.url.slice('/api/v1'.length)) || '/'}`,
        ),
    );
    const missing = [...declared].filter((route) => !registered.has(route));
    const extra = [...registered].filter((route) => !declared.has(route));
    expect(missing).toEqual([]);
    expect(extra).toEqual([]);
  });
});
