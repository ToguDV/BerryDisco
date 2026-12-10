-- M4 audio analysis (ADR-0012, ADR-0006 tier 3). One row per analysed track, written only when
-- a pg-boss round terminates: `done` carries the complete feature set; `failed` records the
-- round's failure and the attempts so far. A `failed` row is terminal only once
-- `attempts >= 3` (FEATURES_MAX_ATTEMPTS in the worker); below that it is retryable — the
-- backfill sweep re-enqueues it and `/server/stats` counts it as pending, not failed. At
-- `attempts >= 3` the sweep stops re-enqueueing the track. A track with no row is pending
-- work, which is what makes the low-priority backfill resumable after a restart without
-- recomputing finished tracks.
--
-- The 512-dim embedding is a plain `double precision[]` with a cardinality check, not a
-- pgvector column: neither `postgres:16-alpine` (deploy/, the test database) ships the vector
-- extension, and nothing stateful may live outside Postgres (ADR-0003). Cosine similarity over
-- 512 doubles is computable in SQL over the array; switching the column type later is an
-- additive migration once the image gains pgvector.

CREATE TABLE IF NOT EXISTS track_features (
  track_id       uuid PRIMARY KEY REFERENCES tracks(id) ON DELETE CASCADE,
  status         text NOT NULL,
  bpm            double precision,
  key            text,
  scale          text,
  energy         double precision,
  valence        double precision,
  loudness       double precision,
  danceability   double precision,
  embedding      double precision[],
  -- Where the numbers came from: `essentia` (essentia.js WASM in the worker) or
  -- `signal-fallback` (BerryDisco's deterministic estimators over the decoded signal, used
  -- only when the WASM analyser cannot run). Never recorded as essentia when it was not.
  -- `none` on `failed` rows: no analysis produced them, so `source`/`analyzer_version`
  -- are meaningless there (the row's `error` and `attempts` are the record).
  source         text NOT NULL,
  analyzer_version text NOT NULL,
  error          text,
  attempts       integer NOT NULL DEFAULT 1,
  analyzed_at    timestamptz NOT NULL DEFAULT now(),
  created_at     timestamptz NOT NULL DEFAULT now(),
  updated_at     timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT track_features_status_check
    CHECK (status IN ('done', 'failed')),
  CONSTRAINT track_features_source_check
    CHECK (source IN ('essentia', 'signal-fallback', 'none')),
  CONSTRAINT track_features_bpm_check
    CHECK (bpm IS NULL OR bpm > 0),
  CONSTRAINT track_features_valence_check
    CHECK (valence IS NULL OR (valence >= 0 AND valence <= 1)),
  CONSTRAINT track_features_danceability_check
    CHECK (danceability IS NULL OR danceability >= 0),
  CONSTRAINT track_features_embedding_check
    CHECK (embedding IS NULL OR cardinality(embedding) = 512),
  CONSTRAINT track_features_done_complete_check
    CHECK (
      status <> 'done'
      OR (
        bpm IS NOT NULL
        AND energy IS NOT NULL
        AND loudness IS NOT NULL
        AND danceability IS NOT NULL
        AND embedding IS NOT NULL
      )
    ),
  CONSTRAINT track_features_failed_error_check
    CHECK (status <> 'failed' OR error IS NOT NULL)
);
CREATE INDEX IF NOT EXISTS track_features_status_idx ON track_features(status);
