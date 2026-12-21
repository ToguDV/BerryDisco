/**
 * AGENTS.md §5: every list endpoint has a deterministic sort and a matching index.
 *
 * PERSIST-1 of the 2026-12-14 audit: `GET /playlists`, `GET /collections`, `GET /genres` and the
 * `year`/`durationMs` sorts of `GET /tracks` ordered on expressions no index led on — a
 * sequential sort over the whole table on the documented list path. The supporting indexes are
 * additive, added by `0009_list_sort_indexes.sql`, and read from the committed snapshot here so a
 * migration that drops one of them fails without needing Postgres.
 *
 * The remaining `/tracks` sorts (`artist`, `album`, `playCount`) order on expressions derived from
 * joins (`COALESCE(pa.name_key, aa.name_key)`, `al.title_key`, `COALESCE(ps.play_count, 0)`) that
 * no single-table index can serve; they are not asserted here.
 *
 * PERSIST-A1 of the 2026-12-20 audit: `GET /albums?sort=year` (and `-year`, both allowed by the
 * `SortAlbums` pattern) ordered on `albums.year` with an `id` tie-break and no index led on it;
 * `0010_audit_albums_index.sql` adds `albums_year_idx` `(year, id)` for the ascending sort (the
 * same shape `0009` gave `tracks`) plus `albums_year_desc_idx` `(year DESC NULLS LAST, id DESC)`
 * for the descending one, because the emitted `NULLS LAST` is not the backward scan of the
 * ascending index. `albums` joins the guarded table list below; the guard matches the `(year, id)`
 * key of the ascending index.
 */
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

interface SnapshotTable {
  name: string;
  indexes: { name: string; definition: string }[];
}

interface Snapshot {
  tables: SnapshotTable[];
}

const snapshot = JSON.parse(
  readFileSync(new URL('./schema-snapshot.json', import.meta.url), 'utf8'),
) as Snapshot;

function definitionsOf(table: string): string[] {
  return (
    snapshot.tables
      .find((entry) => entry.name === table)
      ?.indexes.map((index) => index.definition) ?? []
  );
}

describe('list sort indexes (AGENTS.md §5)', () => {
  it('reads a snapshot that actually lists the indexed tables', () => {
    expect(snapshot.tables.length).toBeGreaterThan(10);
    for (const table of ['playlists', 'collections', 'genres', 'tracks', 'albums']) {
      expect(definitionsOf(table).length, table).toBeGreaterThan(0);
    }
  });

  it.each([
    ['playlists', '(lower(name), id)'],
    ['playlists', '(created_at, id)'],
    ['collections', '(lower(name), id)'],
    ['collections', '(created_at, id)'],
    ['genres', '(lower(name), id)'],
    ['tracks', '(year, id)'],
    ['tracks', '(duration_ms, id)'],
    ['albums', '(year, id)'],
  ])('%s has an index leading on %s', (table, key) => {
    const found = definitionsOf(table).filter((definition) => definition.includes(key));
    expect(found, `${table} indexes: ${definitionsOf(table).join(' | ')}`).not.toEqual([]);
  });
});
