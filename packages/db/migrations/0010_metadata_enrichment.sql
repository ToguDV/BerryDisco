-- External metadata enrichment cache (ADR-0024, docs/SECURITY.md §6.6).
-- One row per entity from an explicit MusicBrainz lookup; a later lookup replaces the row.
-- Display only: enrichment never modifies stored tags or audio files. Additive migration.
CREATE TABLE metadata_enrichments (
  entity_type    text NOT NULL CHECK (entity_type IN ('artist', 'album', 'track')),
  entity_id      uuid NOT NULL,
  source         text NOT NULL CHECK (source IN ('musicbrainz')),
  musicbrainz_id text NOT NULL,
  payload        jsonb NOT NULL,
  fetched_at     timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (entity_type, entity_id)
);
