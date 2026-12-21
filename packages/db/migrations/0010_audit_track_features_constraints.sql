-- PERSIST-A2 (2026-12-20 audit): docs/ARCHITECTURE.md §6 states the row invariants of
-- `track_features`: "A `done` row always carries the complete set (enforced by CHECK
-- constraints); a `failed` row records the attempts so far and is `source = 'none'` with
-- `analyzer_version = 'none'` and every feature/embedding column null (no analysis produced it —
-- a terminally failed re-analysis clears the previous window's numbers rather than keeping them
-- under `failed`)."
--
-- 0006_track_features.sql's `track_features_done_complete_check` left out `key`, `scale` and
-- `valence`, and `track_features_failed_error_check` only required `error IS NOT NULL`: a row
-- could be `done` without a key/scale/valence, or `failed` while still carrying the previous
-- analysis's numbers, source and analyzer_version. The structural snapshot excludes CHECK
-- constraints (docs/qa/TESTING.md §3.3), so this is enforced by the constraints below and by
-- `packages/db/src/track-features-constraints.test.ts` against a migrated database.
--
-- Additive: the existing `done` constraint is replaced (same name, strictly stronger) and a new
-- `failed` shape constraint is added; `track_features_failed_error_check` stays as the narrower
-- `error IS NOT NULL` guard it always was.
ALTER TABLE track_features
  DROP CONSTRAINT IF EXISTS track_features_done_complete_check;
ALTER TABLE track_features
  ADD CONSTRAINT track_features_done_complete_check CHECK (
    status <> 'done'
    OR (
      bpm IS NOT NULL
      AND key IS NOT NULL
      AND scale IS NOT NULL
      AND energy IS NOT NULL
      AND valence IS NOT NULL
      AND loudness IS NOT NULL
      AND danceability IS NOT NULL
      AND embedding IS NOT NULL
    )
  );
ALTER TABLE track_features
  DROP CONSTRAINT IF EXISTS track_features_failed_shape_check;
ALTER TABLE track_features
  ADD CONSTRAINT track_features_failed_shape_check CHECK (
    status <> 'failed'
    OR (
      error IS NOT NULL
      AND source = 'none'
      AND analyzer_version = 'none'
      AND bpm IS NULL
      AND key IS NULL
      AND scale IS NULL
      AND energy IS NULL
      AND valence IS NULL
      AND loudness IS NULL
      AND danceability IS NULL
      AND embedding IS NULL
    )
  );
