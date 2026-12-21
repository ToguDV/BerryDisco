-- PERSIST-A1 (2026-12-20 audit): AGENTS.md §5 requires every list endpoint's deterministic sort
-- to have a matching index. `GET /albums` accepts `SortAlbums` `^-?(title|artist|year|addedAt)$`
-- (docs/api/openapi.yaml) and for `sort=year` / `sort=-year` emits
--   ORDER BY al.year {ASC|DESC} NULLS LAST, al.id {ASC|DESC}
-- (apps/api/src/repositories/browse.ts). No index on `albums` led with `year`, so both directions
-- sorted the whole table. 0009_list_sort_indexes.sql added the equivalent `tracks_year_idx` for
-- `GET /tracks` but not `albums`.
--
-- `albums.year` is nullable (an album with no year tag). A plain `(year, id)` btree (ASC NULLS
-- LAST by default) serves the ASC order; its backward scan is `year DESC NULLS FIRST`, which does
-- not match the emitted `DESC NULLS LAST`, so the descending order needs its own index carrying
-- the NULLS LAST ordering. Both are additive and `IF NOT EXISTS` so a fresh database and a covered
-- one converge; the snapshot is regenerated with `pnpm schema:snapshot`.
CREATE INDEX IF NOT EXISTS albums_year_idx ON albums (year, id);
CREATE INDEX IF NOT EXISTS albums_year_desc_idx ON albums (year DESC NULLS LAST, id DESC);
