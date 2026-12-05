-- BerryDisco M1 schema.
-- The filesystem is the payload; this database is a rebuildable index.

CREATE EXTENSION IF NOT EXISTS pg_trgm;
CREATE EXTENSION IF NOT EXISTS unaccent;

CREATE TABLE users (
  id                 uuid PRIMARY KEY,
  email              text NOT NULL UNIQUE,
  display_name       text NOT NULL,
  password_hash      text NOT NULL,
  password_changed_at timestamptz NOT NULL DEFAULT now(),
  created_at         timestamptz NOT NULL DEFAULT now(),
  last_login_at      timestamptz
);

CREATE TABLE refresh_tokens (
  id           uuid PRIMARY KEY,
  family_id    uuid NOT NULL,
  user_id      uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  token_hash   text NOT NULL,
  device_id    uuid,
  device_name  text,
  platform     text NOT NULL DEFAULT 'unknown',
  user_agent   text,
  created_at   timestamptz NOT NULL DEFAULT now(),
  expires_at   timestamptz NOT NULL,
  revoked_at   timestamptz,
  rotated_from uuid REFERENCES refresh_tokens(id) ON DELETE SET NULL
);
CREATE UNIQUE INDEX refresh_tokens_token_hash_key ON refresh_tokens(token_hash);
CREATE INDEX refresh_tokens_family_idx ON refresh_tokens(family_id);
CREATE INDEX refresh_tokens_user_idx ON refresh_tokens(user_id);

CREATE TABLE artists (
  id         uuid PRIMARY KEY,
  name       text NOT NULL,
  name_key   text NOT NULL,
  sort_name  text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX artists_name_key_key ON artists(name_key);

CREATE TABLE albums (
  id              uuid PRIMARY KEY,
  album_artist_id uuid NOT NULL REFERENCES artists(id) ON DELETE RESTRICT,
  title           text NOT NULL,
  title_key       text NOT NULL,
  year            integer,
  cover_sha256    text,
  created_at      timestamptz NOT NULL DEFAULT now(),
  updated_at      timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX albums_artist_title_key ON albums(album_artist_id, title_key);
CREATE INDEX albums_title_idx ON albums(title_key, id);
CREATE INDEX albums_artist_idx ON albums(album_artist_id);

CREATE TABLE genres (
  id         uuid PRIMARY KEY,
  slug       text NOT NULL,
  name       text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX genres_slug_key ON genres(slug);

CREATE TABLE genre_aliases (
  alias_key text PRIMARY KEY,
  genre_id  uuid NOT NULL REFERENCES genres(id) ON DELETE CASCADE
);
CREATE INDEX genre_aliases_genre_idx ON genre_aliases(genre_id);

CREATE TABLE tracks (
  id                  uuid PRIMARY KEY,
  album_id            uuid NOT NULL REFERENCES albums(id) ON DELETE RESTRICT,
  genre_id            uuid REFERENCES genres(id) ON DELETE SET NULL,
  title               text NOT NULL,
  title_key           text NOT NULL,
  track_no            integer NOT NULL DEFAULT 0,
  disc_no             integer NOT NULL DEFAULT 0,
  duration_ms         integer NOT NULL DEFAULT 0,
  year                integer,
  codec               text NOT NULL,
  container           text NOT NULL,
  bitrate_kbps        integer NOT NULL DEFAULT 0,
  bitrate_mode        text NOT NULL,
  sample_rate_hz      integer NOT NULL DEFAULT 0,
  channels            integer NOT NULL DEFAULT 0,
  metadata_confidence text NOT NULL,
  file_path           text NOT NULL,
  sha256              text NOT NULL,
  file_size           bigint NOT NULL,
  search_doc          tsvector,
  added_at            timestamptz NOT NULL DEFAULT now(),
  updated_at          timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX tracks_file_path_key ON tracks(file_path);
CREATE UNIQUE INDEX tracks_sha256_key ON tracks(sha256);
CREATE INDEX tracks_album_idx ON tracks(album_id, disc_no, track_no);
CREATE INDEX tracks_title_idx ON tracks(title_key, id);
CREATE INDEX tracks_added_idx ON tracks(added_at, id);
CREATE INDEX tracks_genre_idx ON tracks(genre_id);
CREATE INDEX tracks_search_idx ON tracks USING gin(search_doc);
CREATE INDEX tracks_title_trgm_idx ON tracks USING gin(title_key gin_trgm_ops);

CREATE TABLE track_artists (
  track_id  uuid NOT NULL REFERENCES tracks(id) ON DELETE CASCADE,
  artist_id uuid NOT NULL REFERENCES artists(id) ON DELETE RESTRICT,
  position  integer NOT NULL DEFAULT 0,
  PRIMARY KEY (track_id, artist_id)
);
CREATE INDEX track_artists_artist_idx ON track_artists(artist_id, track_id);

CREATE TABLE playlists (
  id          uuid PRIMARY KEY,
  name        text NOT NULL,
  description text,
  is_smart    boolean NOT NULL DEFAULT false,
  rules       jsonb,
  created_at  timestamptz NOT NULL DEFAULT now(),
  updated_at  timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX playlists_name_idx ON playlists(name, id);

CREATE TABLE playlist_items (
  id          uuid PRIMARY KEY,
  playlist_id uuid NOT NULL REFERENCES playlists(id) ON DELETE CASCADE,
  track_id    uuid NOT NULL REFERENCES tracks(id) ON DELETE CASCADE,
  position    integer NOT NULL,
  added_at    timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX playlist_items_playlist_position_idx ON playlist_items(playlist_id, position);
CREATE INDEX playlist_items_track_idx ON playlist_items(track_id);

CREATE TABLE collections (
  id          uuid PRIMARY KEY,
  slug        text UNIQUE,
  name        text NOT NULL,
  description text,
  is_smart    boolean NOT NULL DEFAULT true,
  is_built_in boolean NOT NULL DEFAULT true,
  rules       jsonb NOT NULL,
  created_at  timestamptz NOT NULL DEFAULT now(),
  updated_at  timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX collections_name_idx ON collections(name, id);

CREATE TABLE uploads (
  id                uuid PRIMARY KEY,
  status            text NOT NULL,
  original_filename text NOT NULL,
  declared_size     bigint NOT NULL,
  bytes_received    bigint NOT NULL DEFAULT 0,
  content_type      text,
  sha256_declared   text,
  sha256_actual     text,
  chunk_size        integer NOT NULL DEFAULT 8388608,
  chunk_count       integer NOT NULL,
  album_hint        jsonb,
  created_at        timestamptz NOT NULL DEFAULT now(),
  updated_at        timestamptz NOT NULL DEFAULT now(),
  expires_at        timestamptz NOT NULL,
  completed_at      timestamptz,
  duplicate_track_id uuid REFERENCES tracks(id) ON DELETE SET NULL,
  error_code        text
);
CREATE INDEX uploads_status_idx ON uploads(status);
CREATE INDEX uploads_expires_idx ON uploads(expires_at);

CREATE TABLE upload_chunks (
  upload_id uuid NOT NULL REFERENCES uploads(id) ON DELETE CASCADE,
  idx       integer NOT NULL,
  size      integer NOT NULL,
  sha256    text NOT NULL,
  PRIMARY KEY (upload_id, idx)
);

CREATE TABLE import_jobs (
  id            uuid PRIMARY KEY,
  upload_id     uuid REFERENCES uploads(id) ON DELETE SET NULL,
  status        text NOT NULL,
  progress      integer NOT NULL DEFAULT 0,
  track_id      uuid REFERENCES tracks(id) ON DELETE SET NULL,
  warnings      jsonb NOT NULL DEFAULT '[]'::jsonb,
  error_code    text,
  error_message text,
  attempts      integer NOT NULL DEFAULT 0,
  created_at    timestamptz NOT NULL DEFAULT now(),
  started_at    timestamptz,
  finished_at   timestamptz
);
CREATE INDEX import_jobs_status_idx ON import_jobs(status);
CREATE INDEX import_jobs_upload_idx ON import_jobs(upload_id);

CREATE TABLE play_events (
  id          uuid PRIMARY KEY,
  event_id    uuid NOT NULL,
  device_id   uuid NOT NULL,
  track_id    uuid NOT NULL REFERENCES tracks(id) ON DELETE CASCADE,
  started_at  timestamptz NOT NULL,
  ms_played   integer NOT NULL,
  completed   boolean NOT NULL,
  source      text NOT NULL,
  received_at timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX play_events_device_event_key ON play_events(device_id, event_id);
CREATE INDEX play_events_track_idx ON play_events(track_id, started_at);

CREATE TABLE idempotency_keys (
  key          uuid PRIMARY KEY,
  method       text NOT NULL,
  path         text NOT NULL,
  request_hash text NOT NULL,
  status_code  integer NOT NULL,
  response     jsonb,
  created_at   timestamptz NOT NULL DEFAULT now(),
  expires_at   timestamptz NOT NULL
);
CREATE INDEX idempotency_keys_expires_idx ON idempotency_keys(expires_at);

CREATE OR REPLACE FUNCTION berrydisco_set_updated_at()
RETURNS trigger AS $$
BEGIN
  NEW.updated_at = now();
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER albums_set_updated_at
  BEFORE UPDATE ON albums
  FOR EACH ROW EXECUTE FUNCTION berrydisco_set_updated_at();

CREATE TRIGGER tracks_set_updated_at
  BEFORE UPDATE ON tracks
  FOR EACH ROW EXECUTE FUNCTION berrydisco_set_updated_at();

CREATE TRIGGER playlists_set_updated_at
  BEFORE UPDATE ON playlists
  FOR EACH ROW EXECUTE FUNCTION berrydisco_set_updated_at();

CREATE TRIGGER collections_set_updated_at
  BEFORE UPDATE ON collections
  FOR EACH ROW EXECUTE FUNCTION berrydisco_set_updated_at();

CREATE TRIGGER uploads_set_updated_at
  BEFORE UPDATE ON uploads
  FOR EACH ROW EXECUTE FUNCTION berrydisco_set_updated_at();
