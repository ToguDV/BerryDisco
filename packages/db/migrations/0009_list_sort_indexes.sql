-- PERSIST-1 (2026-12-14 audit): AGENTS.md §5 requires every list endpoint's deterministic sort to
-- have a matching index. These are additive, `IF NOT EXISTS` because a fresh database and a
-- migrated one both reach this state, and the snapshot is regenerated with `pnpm schema:snapshot`.
--
-- `GET /playlists` and `GET /collections` sort by `lower(name)` (`title`) or `created_at`
-- (`addedAt`), tie-broken by `id`; `GET /genres` sorts by `lower(name)` then `id`; `GET /tracks`
-- sorts on `year` and `duration_ms` as well as the `title`/`added_at` indexes 0001 already had.
-- The join-derived `/tracks` sorts (`artist`, `album`, `playCount`) order on expressions from
-- other tables and cannot be served by a single-table index.
CREATE INDEX IF NOT EXISTS playlists_name_lower_idx ON playlists (lower(name), id);
CREATE INDEX IF NOT EXISTS playlists_created_idx ON playlists (created_at, id);
CREATE INDEX IF NOT EXISTS collections_name_lower_idx ON collections (lower(name), id);
CREATE INDEX IF NOT EXISTS collections_created_idx ON collections (created_at, id);
CREATE INDEX IF NOT EXISTS genres_name_lower_idx ON genres (lower(name), id);
CREATE INDEX IF NOT EXISTS tracks_year_idx ON tracks (year, id);
CREATE INDEX IF NOT EXISTS tracks_duration_idx ON tracks (duration_ms, id);
