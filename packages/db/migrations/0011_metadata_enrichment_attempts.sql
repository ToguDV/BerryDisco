-- Background enrichment retry policy (ADR-0027, docs/SECURITY.md §6.6).
-- One row per entity whose last lookup failed: a `not_found` attempt suppresses the sweep for
-- 30 days and an `unavailable` attempt for 1 hour. A successful lookup deletes the row.
-- No foreign key, like metadata_enrichments: deletions and library.gc clear orphan rows.
CREATE TABLE metadata_enrichment_attempts (
  entity_type  text NOT NULL CHECK (entity_type IN ('artist', 'album', 'track')),
  entity_id    uuid NOT NULL,
  outcome      text NOT NULL CHECK (outcome IN ('not_found', 'unavailable')),
  attempted_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (entity_type, entity_id)
);
