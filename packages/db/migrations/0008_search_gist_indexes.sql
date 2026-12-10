-- GiST trigram indexes for the KNN (`<->`) ordering in `GET /search` (tracks group).
--
-- The GIN trigram indexes from 0006 (`tracks_title_trgm_idx`, `albums_title_trgm_idx`,
-- `artists_name_trgm_idx`) answer the `%` threshold filter but return rows in no useful
-- order, so a capped title branch (`ORDER BY title_key <-> term LIMIT 500`) still had to
-- fetch and score every row passing the threshold before it could keep the closest 500.
-- The GiST opclass (`gist_trgm_ops`) supports distance-ordered index scans: the executor
-- walks the index in ascending `<->` distance and stops at the limit.
--
-- Local EXPLAIN (ANALYZE, BUFFERS) on a 20 000-row synthetic catalogue, query
-- `bench track 12345`: the title branch alone was 115 ms sorting 20 000 GIN bitmap rows;
-- with this index the same branch is an 11 ms ordered GiST scan that stops at 500 rows
-- (docs/qa/LOAD_TEST.md §7.5). The GIN indexes stay: they serve the `%` recheck.
--
-- Trade-off, recorded here because it is the cost of the index: GiST trigram indexes are
-- more expensive to maintain on insert than GIN (a balanced tree rebalanced per write, not
-- a pending list). Imports insert one track at a time through the worker, so this is a
-- per-import cost paid once, against a per-search saving on the hottest read path.
CREATE INDEX IF NOT EXISTS tracks_title_trgm_gist_idx ON tracks USING gist (title_key gist_trgm_ops);
CREATE INDEX IF NOT EXISTS albums_title_trgm_gist_idx ON albums USING gist (title_key gist_trgm_ops);
CREATE INDEX IF NOT EXISTS artists_name_trgm_gist_idx ON artists USING gist (name_key gist_trgm_ops);
