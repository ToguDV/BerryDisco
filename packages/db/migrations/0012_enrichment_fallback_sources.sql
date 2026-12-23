-- Fallback enrichment providers (ADR-0029). A row can come from Deezer when MusicBrainz has no
-- match or is unavailable, so the source check gains 'deezer' and musicbrainz_id becomes nullable;
-- the Deezer identifier lives in the payload. Additive migration.
ALTER TABLE metadata_enrichments DROP CONSTRAINT metadata_enrichments_source_check;
ALTER TABLE metadata_enrichments
  ADD CONSTRAINT metadata_enrichments_source_check CHECK (source IN ('musicbrainz', 'deezer'));
ALTER TABLE metadata_enrichments ALTER COLUMN musicbrainz_id DROP NOT NULL;
