-- Indexes for the two `play_events` read paths the M3 surfaces added (2026-12-10). Measured on
-- 50 000 events in PostgreSQL 16.16, before and after:
--
-- 1. `GET /server/playback` reduces the table with
--      DISTINCT ON (device_id, track_id) ORDER BY device_id, track_id, started_at DESC, ...
--    `DISTINCT ON` can only use an index whose leading columns are the `DISTINCT ON` list, so
--    the 0006 index `(device_id, started_at DESC)` could not serve it: the query was a
--    sequential scan plus an external merge sort on disk (98 ms at 50k events). The composite
--    below matches the prefix and the full ordering and turns it into an index scan (37 ms, no
--    disk sort). It also keeps `device_id` leading, so the `?deviceId=` filter still uses an
--    index.
--
-- 2. Every stats endpoint windows on `started_at` (`windowCondition` in
--    `apps/api/src/repositories/stats.ts`) and `/server/stats` reads `max(started_at)`. No
--    index led with that column, so both were sequential scans that grow linearly with an
--    append-only table that has no retention: 26 ms for a seven-day window and 8 ms for the
--    maximum at 50k events. The `(started_at)` index brings them to 0.9 ms and 0.05 ms.
--
-- Additive: two indexes are created. The 0006 `play_events_device_started_idx` is dropped
-- because the composite supersedes it — nothing reads it any more, and the device-filtered
-- resume query is as fast (4.98 ms) through `play_events_device_event_key`. Indexes carry no
-- data, so dropping it loses nothing and saves a btree write per inserted event.

CREATE INDEX IF NOT EXISTS play_events_device_track_started_idx
  ON play_events (device_id, track_id, started_at DESC, received_at DESC, id DESC);

CREATE INDEX IF NOT EXISTS play_events_started_idx
  ON play_events (started_at);

DROP INDEX IF EXISTS play_events_device_started_idx;
