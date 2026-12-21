/**
 * docs truth guards added by the 2026-12-20 audit, package `db` (PERSIST-A3).
 *
 * `docs/ARCHITECTURE.md` §6 claimed smart collections are "`playlists` with `is_smart = true`
 * ... no separate concept", while the schema has a first-class `collections` table
 * (`0001_init.sql`) and the API serves `/collections` (openapi `listCollections`,
 * `listCollectionTracks`) and the same document's §7 lists them separately. The §6 erDiagram
 * omitted `collections` altogether, so the existing DOC-1 column check never noticed it.
 *
 * Static assertions only: file reads, no Postgres, no network.
 */
import { readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

const root = resolve(fileURLToPath(new URL('../', import.meta.url)));
const read = (relative: string): string => readFileSync(join(root, relative), 'utf8');

interface Snapshot {
  tables: { name: string; columns: { name: string }[] }[];
}

const snapshot = JSON.parse(read('packages/db/src/schema-snapshot.json')) as Snapshot;
const columnsByTable = new Map(
  snapshot.tables.map((table) => [table.name, new Set(table.columns.map((c) => c.name))]),
);

/** Entity name -> documented column rows, parsed the same way as `scripts/docs-truth.test.ts`. */
function parseEntities(diagram: string): Map<string, string[]> {
  const entities = new Map<string, string[]>();
  let current: string | null = null;
  for (const raw of diagram.split('\n')) {
    const line = raw.trimEnd();
    if (!line.trim()) continue;
    if (/^\s{2}[a-z_][a-z0-9_]*\s+[|}][|o-]*\{?\s*[a-z_][a-z0-9_]*\s*:/.test(line)) continue;
    const start = /^\s{2}([a-z_][a-z0-9_]*)\s*\{(.*)$/.exec(line);
    if (start) {
      current = start[1]!;
      entities.set(current, []);
      const rest = start[2]!;
      if (rest.replace('}', '').trim()) entities.get(current)!.push(rest.replace('}', '').trim());
      if (rest.includes('}')) current = null;
      continue;
    }
    if (current !== null) {
      const body = line.replace('}', '').trim();
      if (body) entities.get(current)!.push(body);
      if (line.includes('}')) current = null;
    }
  }
  return entities;
}

const architecture = read('docs/ARCHITECTURE.md');
const diagram = /```mermaid\nerDiagram\n([\s\S]*?)```/.exec(architecture)?.[1] ?? '';
const entities = parseEntities(diagram);

describe('docs truth: ARCHITECTURE §6 collections model (PERSIST-A3)', () => {
  it('finds the erDiagram and parses its entities', () => {
    expect(diagram.length).toBeGreaterThan(500);
    expect(entities.size).toBeGreaterThan(8);
  });

  it('draws collections as its own entity with real snapshot columns', () => {
    expect(entities.has('collections'), [...entities.keys()].join(', ')).toBe(true);
    const columns = columnsByTable.get('collections');
    expect(columns).toBeDefined();
    const documented = new Set<string>();
    for (const row of entities.get('collections')!) {
      const column = /^[a-z_]+(?:\[\])*\s+([a-z_][a-z0-9_]*)/.exec(row)?.[1];
      expect(column, `cannot parse column row "${row}"`).toBeDefined();
      expect(columns!.has(column!), `collections.${column} is not in the snapshot`).toBe(true);
      documented.add(column!);
    }
    for (const required of ['id', 'slug', 'is_built_in', 'rules']) {
      expect(documented.has(required), `collections.${required} missing from the erDiagram`).toBe(
        true,
      );
    }
  });

  it('stops calling smart collections playlists with no separate concept', () => {
    expect(architecture).not.toContain('no separate concept');
    // The real model: a dedicated `collections` table served at `/collections`, while `playlists`
    // carry their own is_smart/rules for user smart playlists.
    expect(architecture).toMatch(/`collections` is its own table/);
    expect(architecture).toContain('/collections');
  });
});
