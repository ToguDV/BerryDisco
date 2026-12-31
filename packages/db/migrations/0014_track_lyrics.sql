-- Song lyrics cache (ADR-0032, docs/SECURITY.md §6.6).
-- One row per track that has a cached lyrics answer from a public keyless provider (LRCLIB
-- primary with synced LRC and plain text, lyrics.ovh fallback with plain text). Written by the
-- on-demand `lyrics.fetch` worker job or the manual refresh route; display only, never modifying
-- tags or audio files. `synced_lyrics` holds the raw LRC text and is parsed on read; both text
-- columns are sanitised and capped before insert. The foreign key cascades, so deleting or
-- rescanning a track removes its cached lyrics with no orphan sweep.
CREATE TABLE track_lyrics (
  track_id       uuid PRIMARY KEY REFERENCES tracks(id) ON DELETE CASCADE,
  source         text NOT NULL CHECK (source IN ('lrclib', 'lyricsovh')),
  provider_id    integer,
  instrumental   boolean NOT NULL DEFAULT false,
  plain_lyrics   text,
  synced_lyrics  text,
  fetched_at     timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT track_lyrics_content_check
    CHECK (instrumental OR plain_lyrics IS NOT NULL OR synced_lyrics IS NOT NULL)
);

-- Retry policy for failed lyrics lookups: a `not_found` attempt suppresses a new fetch for
-- 30 days and an `unavailable` attempt for 15 minutes, so a track nobody has lyrics for is not
-- requested again on every play. A successful lookup deletes the row.
CREATE TABLE track_lyrics_attempts (
  track_id     uuid PRIMARY KEY REFERENCES tracks(id) ON DELETE CASCADE,
  outcome      text NOT NULL CHECK (outcome IN ('not_found', 'unavailable')),
  attempted_at timestamptz NOT NULL DEFAULT now()
);
