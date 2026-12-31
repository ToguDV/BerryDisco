-- Opt-in Soulseek acquisition through an operator-run slskd companion (ADR-0031).
-- One durable row per requested download: the search result it resolves to, the slskd batch it
-- was enqueued as, the content staged for validation/import, and the terminal outcome. Product
-- state stays in Postgres; slskd's transfer database is a disposable cache (ADR-0003 amendment).
CREATE TABLE soulseek_downloads (
  id uuid PRIMARY KEY,
  status text NOT NULL DEFAULT 'queued' CHECK (status IN (
    'queued', 'downloading', 'validating', 'awaiting_confirmation', 'importing',
    'succeeded', 'failed', 'cancelled'
  )),
  progress integer NOT NULL DEFAULT 0 CHECK (progress BETWEEN 0 AND 100),
  search_id uuid NOT NULL,
  result_id text NOT NULL CHECK (result_id ~ '^[a-f0-9]{32}$'),
  username text NOT NULL CHECK (length(username) > 0),
  remote_filename text NOT NULL CHECK (length(remote_filename) > 0),
  display_filename text NOT NULL CHECK (length(display_filename) > 0),
  folder text NOT NULL DEFAULT '',
  extension text NOT NULL CHECK (length(extension) > 0),
  size_bytes bigint NOT NULL CHECK (size_bytes > 0),
  bytes_transferred bigint NOT NULL DEFAULT 0 CHECK (bytes_transferred >= 0),
  bitrate_kbps integer CHECK (bitrate_kbps IS NULL OR bitrate_kbps >= 0),
  duration_ms integer CHECK (duration_ms IS NULL OR duration_ms >= 0),
  sample_rate_hz integer CHECK (sample_rate_hz IS NULL OR sample_rate_hz >= 0),
  bit_depth integer CHECK (bit_depth IS NULL OR bit_depth >= 0),
  lossless boolean NOT NULL DEFAULT false,
  batch_id uuid,
  transfer_id uuid,
  upload_id uuid,
  import_id uuid,
  track_id uuid REFERENCES tracks(id) ON DELETE SET NULL,
  attempts integer NOT NULL DEFAULT 0 CHECK (attempts >= 0),
  already_in_library boolean NOT NULL DEFAULT false,
  warnings jsonb NOT NULL DEFAULT '[]'::jsonb CHECK (jsonb_typeof(warnings) = 'array'),
  error_code text,
  error_message text,
  confirmed_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  finished_at timestamptz
);

CREATE INDEX soulseek_downloads_created_idx
  ON soulseek_downloads (created_at DESC, id DESC);

CREATE INDEX soulseek_downloads_active_idx
  ON soulseek_downloads (status, updated_at)
  WHERE status IN ('queued', 'downloading', 'validating', 'awaiting_confirmation', 'importing');

CREATE INDEX soulseek_downloads_result_idx
  ON soulseek_downloads (result_id, created_at DESC);
