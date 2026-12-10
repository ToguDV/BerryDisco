-- Search tuning for `GET /search` (M3). Two additive pieces, no schema change:
--
-- 1. Two trigram indexes. `tracks.title_key` already has one (`tracks_title_trgm_idx`,
--    0001); albums and artists did not, so the typo-tolerant branches of the search query
--    would fall back to a sequential scan whenever the query is misspelled.
-- 2. A backfill of the derived `search_doc` column so it is accent-folded (`unaccent`).
--    The writers (`apps/worker/src/import.ts`, `refreshSearchDoc` in
--    `apps/api/src/repositories/tracks.ts`) apply `unaccent` from now on; without this pass,
--    rows imported earlier keep accented lexemes and a query for `bjork` would not match
--    `Björk`. The column is derived data: recomputing it is idempotent and loses nothing.
--
-- `pg_trgm` and `unaccent` are created by 0001; no extension is added here.

CREATE INDEX IF NOT EXISTS albums_title_trgm_idx ON albums USING gin (title_key gin_trgm_ops);
CREATE INDEX IF NOT EXISTS artists_name_trgm_idx ON artists USING gin (name_key gin_trgm_ops);

UPDATE tracks t
SET search_doc = to_tsvector(
  'simple',
  unaccent(
    coalesce(t.title, '') || ' ' ||
    coalesce(al.title, '') || ' ' ||
    coalesce((
      SELECT string_agg(a.name, ' ' ORDER BY ta.position, a.name)
      FROM track_artists ta JOIN artists a ON a.id = ta.artist_id
      WHERE ta.track_id = t.id
    ), '')
  )
)
FROM albums al
WHERE al.id = t.album_id;
