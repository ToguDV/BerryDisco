import {
  bigint,
  boolean,
  customType,
  doublePrecision,
  index,
  integer,
  jsonb,
  pgTable,
  primaryKey,
  text,
  timestamp,
  uniqueIndex,
  uuid,
} from 'drizzle-orm/pg-core';

/** PostgreSQL `tsvector`; populated by the application and used from M3. */
const tsvector = customType<{ data: string; driverData: string }>({
  dataType: () => 'tsvector',
});

const timestamps = {
  createdAt: timestamp('created_at', { withTimezone: true, mode: 'date' }).notNull().defaultNow(),
  updatedAt: timestamp('updated_at', { withTimezone: true, mode: 'date' }).notNull().defaultNow(),
};

export const users = pgTable('users', {
  id: uuid('id').primaryKey(),
  email: text('email').notNull().unique(),
  displayName: text('display_name').notNull(),
  passwordHash: text('password_hash').notNull(),
  passwordChangedAt: timestamp('password_changed_at', { withTimezone: true, mode: 'date' })
    .notNull()
    .defaultNow(),
  createdAt: timestamps.createdAt,
  lastLoginAt: timestamp('last_login_at', { withTimezone: true, mode: 'date' }),
});

export const refreshTokens = pgTable(
  'refresh_tokens',
  {
    id: uuid('id').primaryKey(),
    familyId: uuid('family_id').notNull(),
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    tokenHash: text('token_hash').notNull(),
    deviceId: uuid('device_id'),
    deviceName: text('device_name'),
    platform: text('platform').notNull().default('unknown'),
    userAgent: text('user_agent'),
    createdAt: timestamps.createdAt,
    expiresAt: timestamp('expires_at', { withTimezone: true, mode: 'date' }).notNull(),
    revokedAt: timestamp('revoked_at', { withTimezone: true, mode: 'date' }),
    rotatedFrom: uuid('rotated_from'),
  },
  (table) => [
    uniqueIndex('refresh_tokens_token_hash_key').on(table.tokenHash),
    index('refresh_tokens_family_idx').on(table.familyId),
    index('refresh_tokens_user_idx').on(table.userId),
  ],
);

export const artists = pgTable(
  'artists',
  {
    id: uuid('id').primaryKey(),
    name: text('name').notNull(),
    nameKey: text('name_key').notNull(),
    sortName: text('sort_name').notNull(),
    // Stored accent-folded vector for `GET /search`, trigger-maintained
    // (migration 0007_search_group_docs.sql), GIN-indexed as `artists_search_idx`.
    searchDoc: tsvector('search_doc'),
    createdAt: timestamps.createdAt,
  },
  (table) => [uniqueIndex('artists_name_key_key').on(table.nameKey)],
);

export const albums = pgTable(
  'albums',
  {
    id: uuid('id').primaryKey(),
    albumArtistId: uuid('album_artist_id')
      .notNull()
      .references(() => artists.id, { onDelete: 'restrict' }),
    title: text('title').notNull(),
    titleKey: text('title_key').notNull(),
    year: integer('year'),
    coverSha256: text('cover_sha256'),
    // Stored accent-folded vector for `GET /search`, trigger-maintained
    // (migration 0007_search_group_docs.sql), GIN-indexed as `albums_search_idx`.
    searchDoc: tsvector('search_doc'),
    createdAt: timestamps.createdAt,
    updatedAt: timestamps.updatedAt,
  },
  (table) => [
    uniqueIndex('albums_artist_title_key').on(table.albumArtistId, table.titleKey),
    index('albums_title_idx').on(table.titleKey, table.id),
    index('albums_artist_idx').on(table.albumArtistId),
  ],
);

export const genres = pgTable(
  'genres',
  {
    id: uuid('id').primaryKey(),
    slug: text('slug').notNull(),
    name: text('name').notNull(),
    createdAt: timestamps.createdAt,
  },
  (table) => [uniqueIndex('genres_slug_key').on(table.slug)],
);

export const genreAliases = pgTable(
  'genre_aliases',
  {
    aliasKey: text('alias_key').primaryKey(),
    genreId: uuid('genre_id')
      .notNull()
      .references(() => genres.id, { onDelete: 'cascade' }),
  },
  (table) => [index('genre_aliases_genre_idx').on(table.genreId)],
);

export const tracks = pgTable(
  'tracks',
  {
    id: uuid('id').primaryKey(),
    albumId: uuid('album_id')
      .notNull()
      .references(() => albums.id, { onDelete: 'restrict' }),
    genreId: uuid('genre_id').references(() => genres.id, { onDelete: 'set null' }),
    title: text('title').notNull(),
    titleKey: text('title_key').notNull(),
    trackNo: integer('track_no').notNull().default(0),
    discNo: integer('disc_no').notNull().default(0),
    durationMs: integer('duration_ms').notNull().default(0),
    year: integer('year'),
    codec: text('codec').notNull(),
    container: text('container').notNull(),
    bitrateKbps: integer('bitrate_kbps').notNull().default(0),
    bitrateMode: text('bitrate_mode').notNull(),
    sampleRateHz: integer('sample_rate_hz').notNull().default(0),
    channels: integer('channels').notNull().default(0),
    metadataConfidence: text('metadata_confidence').notNull(),
    filePath: text('file_path').notNull(),
    sha256: text('sha256').notNull(),
    fileSize: bigint('file_size', { mode: 'number' }).notNull(),
    // Tag write-back state (ADR-0015). `sha256` is the digest of the bytes on
    // disk; a write moves the previous digest into `track_content_hashes`.
    tagWriteStatus: text('tag_write_status').notNull().default('none'),
    tagWriteError: text('tag_write_error'),
    tagWriteRevision: integer('tag_write_revision').notNull().default(0),
    tagWriteSha256: text('tag_write_sha256'),
    tagWriteAt: timestamp('tag_write_at', { withTimezone: true, mode: 'date' }),
    tagWriteClaimedAt: timestamp('tag_write_claimed_at', { withTimezone: true, mode: 'date' }),
    searchDoc: tsvector('search_doc'),
    addedAt: timestamp('added_at', { withTimezone: true, mode: 'date' }).notNull().defaultNow(),
    updatedAt: timestamps.updatedAt,
  },
  (table) => [
    uniqueIndex('tracks_file_path_key').on(table.filePath),
    uniqueIndex('tracks_sha256_key').on(table.sha256),
    index('tracks_album_idx').on(table.albumId, table.discNo, table.trackNo),
    index('tracks_title_idx').on(table.titleKey, table.id),
    index('tracks_added_idx').on(table.addedAt, table.id),
    index('tracks_artist_sort_idx').on(table.id),
  ],
);

export const trackContentHashes = pgTable(
  'track_content_hashes',
  {
    sha256: text('sha256').primaryKey(),
    trackId: uuid('track_id')
      .notNull()
      .references(() => tracks.id, { onDelete: 'cascade' }),
    supersededAt: timestamp('superseded_at', { withTimezone: true, mode: 'date' })
      .notNull()
      .defaultNow(),
  },
  (table) => [index('track_content_hashes_track_idx').on(table.trackId)],
);

export const trackArtists = pgTable(
  'track_artists',
  {
    trackId: uuid('track_id')
      .notNull()
      .references(() => tracks.id, { onDelete: 'cascade' }),
    artistId: uuid('artist_id')
      .notNull()
      .references(() => artists.id, { onDelete: 'restrict' }),
    position: integer('position').notNull().default(0),
  },
  (table) => [
    primaryKey({ columns: [table.trackId, table.artistId] }),
    index('track_artists_artist_idx').on(table.artistId),
  ],
);

export const playlists = pgTable(
  'playlists',
  {
    id: uuid('id').primaryKey(),
    name: text('name').notNull(),
    description: text('description'),
    isSmart: boolean('is_smart').notNull().default(false),
    rules: jsonb('rules'),
    createdAt: timestamps.createdAt,
    updatedAt: timestamps.updatedAt,
  },
  (table) => [index('playlists_name_idx').on(table.name, table.id)],
);

export const playlistItems = pgTable(
  'playlist_items',
  {
    id: uuid('id').primaryKey(),
    playlistId: uuid('playlist_id')
      .notNull()
      .references(() => playlists.id, { onDelete: 'cascade' }),
    trackId: uuid('track_id')
      .notNull()
      .references(() => tracks.id, { onDelete: 'cascade' }),
    position: integer('position').notNull(),
    addedAt: timestamp('added_at', { withTimezone: true, mode: 'date' }).notNull().defaultNow(),
  },
  (table) => [
    index('playlist_items_playlist_position_idx').on(table.playlistId, table.position),
    index('playlist_items_track_idx').on(table.trackId),
  ],
);

export const collections = pgTable(
  'collections',
  {
    id: uuid('id').primaryKey(),
    slug: text('slug').unique(),
    name: text('name').notNull(),
    description: text('description'),
    isSmart: boolean('is_smart').notNull().default(true),
    isBuiltIn: boolean('is_built_in').notNull().default(true),
    rules: jsonb('rules').notNull(),
    createdAt: timestamps.createdAt,
    updatedAt: timestamps.updatedAt,
  },
  (table) => [index('collections_name_idx').on(table.name, table.id)],
);

export const uploads = pgTable(
  'uploads',
  {
    id: uuid('id').primaryKey(),
    status: text('status').notNull(),
    originalFilename: text('original_filename').notNull(),
    declaredSize: bigint('declared_size', { mode: 'number' }).notNull(),
    bytesReceived: bigint('bytes_received', { mode: 'number' }).notNull().default(0),
    contentType: text('content_type'),
    sha256Declared: text('sha256_declared'),
    sha256Actual: text('sha256_actual'),
    chunkSize: integer('chunk_size').notNull().default(8_388_608),
    chunkCount: integer('chunk_count').notNull(),
    albumHint: jsonb('album_hint'),
    createdAt: timestamps.createdAt,
    updatedAt: timestamps.updatedAt,
    expiresAt: timestamp('expires_at', { withTimezone: true, mode: 'date' }).notNull(),
    completedAt: timestamp('completed_at', { withTimezone: true, mode: 'date' }),
    duplicateTrackId: uuid('duplicate_track_id').references(() => tracks.id, {
      onDelete: 'set null',
    }),
    errorCode: text('error_code'),
  },
  (table) => [
    index('uploads_status_idx').on(table.status),
    index('uploads_expires_idx').on(table.expiresAt),
  ],
);

export const uploadChunks = pgTable(
  'upload_chunks',
  {
    uploadId: uuid('upload_id')
      .notNull()
      .references(() => uploads.id, { onDelete: 'cascade' }),
    idx: integer('idx').notNull(),
    size: integer('size').notNull(),
    sha256: text('sha256').notNull(),
  },
  (table) => [primaryKey({ columns: [table.uploadId, table.idx] })],
);

export const importJobs = pgTable(
  'import_jobs',
  {
    id: uuid('id').primaryKey(),
    uploadId: uuid('upload_id').references(() => uploads.id, { onDelete: 'set null' }),
    status: text('status').notNull(),
    progress: integer('progress').notNull().default(0),
    trackId: uuid('track_id').references(() => tracks.id, { onDelete: 'set null' }),
    warnings: jsonb('warnings').notNull().default([]),
    errorCode: text('error_code'),
    errorMessage: text('error_message'),
    attempts: integer('attempts').notNull().default(0),
    createdAt: timestamps.createdAt,
    startedAt: timestamp('started_at', { withTimezone: true, mode: 'date' }),
    finishedAt: timestamp('finished_at', { withTimezone: true, mode: 'date' }),
  },
  (table) => [
    index('import_jobs_status_idx').on(table.status),
    index('import_jobs_upload_idx').on(table.uploadId),
  ],
);

/**
 * M4 audio analysis (ADR-0012): one row per analysed track. `done` rows carry the
 * complete feature set; `failed` rows record the attempts so far and are terminal only
 * at `attempts >= 3` (below that they are retryable and count as pending in stats).
 * No row means pending, which is the backfill's resumable state. `embedding` is
 * `double precision[]` (512 dims) rather than pgvector — see migration
 * `0006_track_features.sql`.
 */
export const trackFeatures = pgTable(
  'track_features',
  {
    trackId: uuid('track_id')
      .primaryKey()
      .references(() => tracks.id, { onDelete: 'cascade' }),
    status: text('status').notNull(),
    bpm: doublePrecision('bpm'),
    key: text('key'),
    scale: text('scale'),
    energy: doublePrecision('energy'),
    valence: doublePrecision('valence'),
    loudness: doublePrecision('loudness'),
    danceability: doublePrecision('danceability'),
    embedding: doublePrecision('embedding').array(),
    source: text('source').notNull(),
    analyzerVersion: text('analyzer_version').notNull(),
    error: text('error'),
    attempts: integer('attempts').notNull().default(1),
    analyzedAt: timestamp('analyzed_at', { withTimezone: true, mode: 'date' })
      .notNull()
      .defaultNow(),
    createdAt: timestamps.createdAt,
    updatedAt: timestamps.updatedAt,
  },
  (table) => [index('track_features_status_idx').on(table.status)],
);

export const playEvents = pgTable(
  'play_events',
  {
    id: uuid('id').primaryKey(),
    eventId: uuid('event_id').notNull(),
    deviceId: uuid('device_id').notNull(),
    trackId: uuid('track_id')
      .notNull()
      .references(() => tracks.id, { onDelete: 'cascade' }),
    startedAt: timestamp('started_at', { withTimezone: true, mode: 'date' }).notNull(),
    msPlayed: integer('ms_played').notNull(),
    positionMs: integer('position_ms'),
    completed: boolean('completed').notNull(),
    source: text('source').notNull(),
    receivedAt: timestamp('received_at', { withTimezone: true, mode: 'date' })
      .notNull()
      .defaultNow(),
  },
  (table) => [
    uniqueIndex('play_events_device_event_key').on(table.deviceId, table.eventId),
    index('play_events_track_idx').on(table.trackId, table.startedAt),
    // Multi-device resume (0007): `DISTINCT ON (device_id, track_id)` can only use an index that
    // leads with both columns; the ordering tail matches the query's ORDER BY, so it also
    // supplies the order instead of a sort.
    index('play_events_device_track_started_idx').on(
      table.deviceId,
      table.trackId,
      table.startedAt.desc(),
      table.receivedAt.desc(),
      table.id.desc(),
    ),
    // Stats windows and `max(started_at)` (0007): every `GET /server/stats/*` filters here.
    index('play_events_started_idx').on(table.startedAt),
  ],
);

export const idempotencyKeys = pgTable(
  'idempotency_keys',
  {
    key: uuid('key').primaryKey(),
    method: text('method').notNull(),
    path: text('path').notNull(),
    requestHash: text('request_hash').notNull(),
    statusCode: integer('status_code').notNull(),
    response: jsonb('response'),
    createdAt: timestamps.createdAt,
    expiresAt: timestamp('expires_at', { withTimezone: true, mode: 'date' }).notNull(),
  },
  (table) => [index('idempotency_keys_expires_idx').on(table.expiresAt)],
);

export const loginFailures = pgTable(
  'login_failures',
  {
    id: uuid('id').primaryKey(),
    ip: text('ip').notNull(),
    emailHash: text('email_hash').notNull(),
    email: text('email').notNull(),
    attemptedAt: timestamp('attempted_at', { withTimezone: true, mode: 'date' }).notNull().defaultNow(),
  },
  (table) => [
    index('login_failures_ip_time_idx').on(table.ip, table.attemptedAt),
    index('login_failures_email_time_idx').on(table.emailHash, table.attemptedAt),
  ],
);

export const schemaMigrations = pgTable('schema_migrations', {
  name: text('name').primaryKey(),
  appliedAt: timestamp('applied_at', { withTimezone: true, mode: 'date' }).notNull().defaultNow(),
});
