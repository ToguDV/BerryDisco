-- Index for the `DISTINCT ON (device_id, track_id)` latest-event-per-pair read
-- behind `GET /server/playback` (capability `playback.resume`).
--
-- The existing `play_events_device_started_idx (device_id, started_at DESC)`
-- serves the deviceId filter but not the DISTINCT ON order
-- `(device_id, track_id, started_at DESC, received_at DESC, id DESC)`, so the
-- unfiltered "continue listening" read sorted the whole append-only table.
-- This index carries that exact order; it is additive and loses nothing.

CREATE INDEX IF NOT EXISTS play_events_device_track_started_idx
  ON play_events(device_id, track_id, started_at DESC, received_at DESC, id DESC);
