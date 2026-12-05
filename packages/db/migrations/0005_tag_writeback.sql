-- Tag write-back (ADR-0015). `PATCH /tracks` now writes the edited tags into the
-- file; the file's digest therefore changes and the previous digest has to stay
-- resolvable so re-importing an older copy is still recognised as the same track.
--
-- The write state lives on the track so a crash between `rename()` and the
-- digest update is recoverable: `tag_write_sha256` records the digest the
-- in-flight write will produce, and library.gc adopts or reverts it.

ALTER TABLE tracks
  ADD COLUMN IF NOT EXISTS tag_write_status text NOT NULL DEFAULT 'none',
  ADD COLUMN IF NOT EXISTS tag_write_error text,
  ADD COLUMN IF NOT EXISTS tag_write_revision integer NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS tag_write_sha256 text,
  ADD COLUMN IF NOT EXISTS tag_write_at timestamptz,
  ADD COLUMN IF NOT EXISTS tag_write_claimed_at timestamptz;

ALTER TABLE tracks
  ADD CONSTRAINT tracks_tag_write_status_check
  CHECK (tag_write_status IN ('none', 'pending', 'running', 'written', 'failed', 'unsupported'));

-- Superseded digests. Globally unique for the same reason `tracks.sha256` is:
-- two rows must never claim the same bytes, whether they are current or past.
CREATE TABLE IF NOT EXISTS track_content_hashes (
  sha256        text PRIMARY KEY,
  track_id      uuid NOT NULL REFERENCES tracks(id) ON DELETE CASCADE,
  superseded_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS track_content_hashes_track_idx ON track_content_hashes(track_id);
