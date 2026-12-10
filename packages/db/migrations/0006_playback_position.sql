-- Multi-device resume (`GET /server/playback`, capability `playback.resume`).
--
-- `ms_played` says how long a listen lasted, not where the playhead stopped: a
-- seek followed by a pause reports the same `ms_played` as neither. Clients now
-- report `positionMs` (the offset when the event was emitted) alongside it.
-- The column is nullable and additive: events ingested before this migration
-- have no position, and the resume endpoint reports their `ms_played` instead.

ALTER TABLE play_events
  ADD COLUMN IF NOT EXISTS position_ms integer;

ALTER TABLE play_events
  ADD CONSTRAINT play_events_position_ms_check
  CHECK (position_ms IS NULL OR position_ms BETWEEN 0 AND 14400000);

CREATE INDEX IF NOT EXISTS play_events_device_started_idx
  ON play_events(device_id, started_at DESC);
