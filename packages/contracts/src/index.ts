import { z } from 'zod';
import type { components, operations } from './generated/openapi.js';

export type Schema = components['schemas'];
export type Operation = operations;

export type User = Schema['User'];
export type AuthTokens = Schema['AuthTokens'];
export type Track = Schema['Track'];
export type Album = Schema['Album'];
export type Artist = Schema['Artist'];
export type RelatedArtistList = Schema['RelatedArtistList'];
export type ArtistEnrichment = Schema['ArtistEnrichment'];
export type AlbumEnrichment = Schema['AlbumEnrichment'];
export type TrackEnrichment = Schema['TrackEnrichment'];
export type TrackLyrics = Schema['TrackLyrics'];
export type LyricsLine = Schema['LyricsLine'];
export type EnrichmentLink = Schema['EnrichmentLink'];
export type ArtistImage = Schema['ArtistImage'];
export type AlbumCover = Schema['AlbumCover'];
export type ArtistPopularity = Schema['ArtistPopularity'];
export type MetadataEnrichment = ArtistEnrichment | AlbumEnrichment | TrackEnrichment;
export type Genre = Schema['Genre'];
export type Playlist = Schema['Playlist'];
export type PlaylistItem = Schema['PlaylistItem'];
export type Collection = Schema['Collection'];
export type UploadSession = Schema['UploadSession'];
export type ImportJob = Schema['ImportJob'];
export type ServerInfo = Schema['ServerInfo'];
export type ServerStats = Schema['ServerStats'];
export type TrackStat = Schema['TrackStat'];
export type TrackStatsList = Schema['TrackStatsList'];
export type AlbumStat = Schema['AlbumStat'];
export type AlbumStatsList = Schema['AlbumStatsList'];
export type ArtistStat = Schema['ArtistStat'];
export type ArtistStatsList = Schema['ArtistStatsList'];
export type YearMonthStat = Schema['YearMonthStat'];
export type YearInReviewStats = Schema['YearInReviewStats'];
export type PlaybackResume = Schema['PlaybackResume'];
export type PlaybackResumeList = Schema['PlaybackResumeList'];
export type PlaybackEvent = Schema['PlaybackEvent'];
export type SearchResults = Schema['SearchResults'];
export type SoulseekSearch = Schema['SoulseekSearch'];
export type SoulseekSearchResult = Schema['SoulseekSearchResult'];
export type SoulseekDownload = Schema['SoulseekDownload'];
export type SoulseekDownloadList = Schema['SoulseekDownloadList'];
export type SoulseekDownloadStatus = SoulseekDownload['status'];
export type SoulseekDownloadWarning = Schema['SoulseekDownloadWarning'];
export type RecommendationItem = Schema['RecommendationItem'];
export type RecommendationReason = RecommendationItem['reason'];
export type RecommendationList = Schema['RecommendationList'];
export type Paginated<T> = { items: T[]; nextCursor: string | null; total?: number };
export type ApiErrorBody = Schema['Error'];

export const API_VERSION = 'v1';
export const SERVER_VERSION = '1.0.0';
export const ACCESS_TOKEN_TTL_SECONDS = 900;
export const REFRESH_TOKEN_TTL_SECONDS = 2_592_000;
export const JWT_AUDIENCE = 'berrydisco-client';
export const CHUNK_SIZE_BYTES = 8_388_608;
export const MAX_PAGE_SIZE = 200;
export const DEFAULT_PAGE_SIZE = 50;
/** `GET /search`: the contract caps each result group at 50 (`LimitSearch`). */
export const MAX_SEARCH_PAGE_SIZE = 50;
export const DEFAULT_SEARCH_PAGE_SIZE = 10;
export const SEARCH_TYPES = ['tracks', 'albums', 'artists'] as const;
/** Soulseek acquisition bounds (ADR-0031). */
export const SOULSEEK_MAX_QUERY_LENGTH = 200;
export const SOULSEEK_MAX_RESULTS = 200;
export const SOULSEEK_MAX_ACTIVE_DOWNLOADS = 10;
export const SOULSEEK_DOWNLOAD_LIMIT_DEFAULT = 50;
export const SOULSEEK_DOWNLOAD_LIMIT_MAX = 200;
export const SOULSEEK_ACTIVE_STATUSES = [
  'queued',
  'downloading',
  'validating',
  'awaiting_confirmation',
  'importing',
] as const;
/** `GET /imports?ids=` ceiling: one poll covers at most this many import jobs. */
export const MAX_IMPORT_BATCH = 100;
/**
 * `GET /recommendations/*` size, mirroring the contract's `LimitRecommendations`. Twenty is the
 * exit criterion's list length (ROADMAP M4); fifty is the ceiling a caller may ask for.
 */
export const DEFAULT_RECOMMENDATION_LIMIT = 20;
export const MAX_RECOMMENDATION_LIMIT = 50;
export const DEFAULT_RELATED_ARTIST_LIMIT = 8;
export const MAX_RELATED_ARTIST_LIMIT = 50;

export const CAPABILITIES = [
  'auth.refresh-rotation',
  'upload.chunked',
  'upload.resume',
  'upload.dedupe',
  'stream.range',
  'stream.etag',
  'media.cover',
  'library.patch',
  'library.patch.tag-writeback',
  'library.delete',
  'playlists.reorder',
  'playlists.mutations.replay',
  'collections.smart',
  'tracks.filter.metadataConfidence',
  'playback.events',
  'search',
  'stats.detail',
  'playback.resume',
  'library.organise',
  'recommendations',
] as const;

/**
 * Every error code the API contract defines (`Error.error.code` in
 * docs/api/openapi.yaml), derived from the generated schema so a code added to
 * the document propagates without a hand-maintained copy (ADR-0014).
 */
export type ErrorCode = Schema['Error']['error']['code'];

// `android` is retained for refresh-token rows and play events stored before ADR-0023 removed
// the Android client; no supported client sends it.
export const PLATFORMS = ['desktop', 'android', 'cli', 'unknown'] as const;
export const PLAYBACK_SOURCES = ['desktop', 'android', 'cli', 'unknown'] as const;
export const CODECS = [
  'flac',
  'mp3',
  'aac',
  'alac',
  'vorbis',
  'opus',
  'pcm',
  'aiff',
  'wma',
  'ape',
  'dsd',
  'unknown',
] as const;
export const CONTAINERS = [
  'flac',
  'mp3',
  'mp4',
  'ogg',
  'wav',
  'aiff',
  'wma',
  'ape',
  'dsf',
  'unknown',
] as const;
export const BITRATE_MODES = ['lossless', 'lossy'] as const;
export const METADATA_CONFIDENCES = ['low', 'medium', 'high'] as const;
export const UPLOAD_STATUSES = ['open', 'completed', 'cancelled', 'expired'] as const;
export const IMPORT_STATUSES = ['queued', 'running', 'succeeded', 'failed', 'partial'] as const;

export const SMART_RULE_FIELDS = [
  'year',
  'addedAt',
  'genre',
  'artist',
  'album',
  'playCount',
  'lastPlayedAt',
  'bitrateMode',
  'durationMs',
  'codec',
  'metadataConfidence',
] as const;

export const SMART_RULE_OPS = [
  'eq',
  'neq',
  'in',
  'gt',
  'gte',
  'lt',
  'lte',
  'withinDays',
  'contains',
] as const;

export type SmartRuleField = (typeof SMART_RULE_FIELDS)[number];
export type SmartRuleOp = (typeof SMART_RULE_OPS)[number];
export type SmartRuleValue = string | number | boolean | (string | number)[];

const uuid = z.string().uuid();
const isoUtc = z.string().datetime({ offset: false });
/** RFC 3339 with an offset (documented `format: date-time`); used only where the
 * client clock may report `+00:00` instead of `Z` (playback `startedAt`). */
const isoOffset = z.string().datetime({ offset: true });

const smartRuleValue = z.union([
  z.string(),
  z.number(),
  z.boolean(),
  z.array(z.union([z.string(), z.number()])).min(1).max(50),
]);

export const smartRuleSchema = z
  .object({
    field: z.enum(SMART_RULE_FIELDS),
    op: z.enum(SMART_RULE_OPS),
    value: smartRuleValue,
  })
  .strict();

export const smartRulesSchema = z.union([
  z.object({ all: z.array(smartRuleSchema).min(1).max(25) }).strict(),
  z.object({ any: z.array(smartRuleSchema).min(1).max(25) }).strict(),
]);

export type SmartRule = z.infer<typeof smartRuleSchema>;
export type SmartRules = z.infer<typeof smartRulesSchema>;

const TEXT_FIELDS: ReadonlySet<SmartRuleField> = new Set([
  'genre',
  'artist',
  'album',
  'codec',
  'bitrateMode',
  'metadataConfidence',
]);
const DATE_FIELDS: ReadonlySet<SmartRuleField> = new Set(['addedAt', 'lastPlayedAt']);
const NUMBER_FIELDS: ReadonlySet<SmartRuleField> = new Set([
  'year',
  'playCount',
  'durationMs',
]);
const CONTAINS_FIELDS: ReadonlySet<SmartRuleField> = new Set(['genre', 'artist', 'album']);

/**
 * Validates a field/operator/value combination. Zod cannot express this as a
 * static schema, so it runs after parsing and throws a `RuleValidationError`
 * that the route turns into `422 validation_failed` naming the field.
 */
export function validateRuleValue(rule: SmartRule): string | null {
  const { field, op, value } = rule;

  if (op === 'in') {
    if (!Array.isArray(value)) return 'value must be an array for op "in"';
    if (TEXT_FIELDS.has(field) && value.some((v) => typeof v !== 'string')) {
      return `value for field "${field}" must contain strings`;
    }
    if (NUMBER_FIELDS.has(field) && value.some((v) => typeof v !== 'number')) {
      return `value for field "${field}" must contain numbers`;
    }
    if (DATE_FIELDS.has(field)) return 'op "in" is not supported for date fields';
    if (field === 'bitrateMode' && value.some((v) => v !== 'lossless' && v !== 'lossy')) {
      return 'bitrateMode values must be "lossless" or "lossy"';
    }
    if (
      field === 'metadataConfidence' &&
      value.some((v) => v !== 'low' && v !== 'medium' && v !== 'high')
    ) {
      return 'metadataConfidence values must be "low", "medium" or "high"';
    }
    if (field === 'codec' && value.some((v) => !CODECS.includes(v as (typeof CODECS)[number]))) {
      return `codec values must be one of: ${CODECS.join(', ')}`;
    }
    return null;
  }

  if (op === 'withinDays') {
    if (!DATE_FIELDS.has(field)) return `op "withinDays" is only valid for date fields`;
    if (typeof value !== 'number' || !Number.isInteger(value) || value < 0 || value > 36500) {
      return 'value for op "withinDays" must be a non-negative integer';
    }
    return null;
  }

  if (op === 'contains') {
    if (!CONTAINS_FIELDS.has(field)) return `op "contains" is not valid for field "${field}"`;
    if (typeof value !== 'string') return 'value for op "contains" must be a string';
    return null;
  }

  if (['gt', 'gte', 'lt', 'lte'].includes(op) && !NUMBER_FIELDS.has(field) && !DATE_FIELDS.has(field)) {
    return `op "${op}" is only valid for numeric or date fields`;
  }

  if (Array.isArray(value)) return 'only op "in" accepts an array value';

  if (TEXT_FIELDS.has(field)) {
    if (typeof value !== 'string') return `value for field "${field}" must be a string`;
    if (field === 'bitrateMode' && value !== 'lossless' && value !== 'lossy') {
      return 'bitrateMode must be "lossless" or "lossy"';
    }
    if (
      field === 'metadataConfidence' &&
      value !== 'low' &&
      value !== 'medium' &&
      value !== 'high'
    ) {
      return 'metadataConfidence must be "low", "medium" or "high"';
    }
    if (field === 'codec' && !CODECS.includes(value as (typeof CODECS)[number])) {
      return `codec must be one of: ${CODECS.join(', ')}`;
    }
    return null;
  }

  if (DATE_FIELDS.has(field)) {
    if (typeof value !== 'string' || Number.isNaN(Date.parse(value))) {
      return `value for field "${field}" must be an ISO-8601 timestamp`;
    }
    return null;
  }

  if (NUMBER_FIELDS.has(field)) {
    if (typeof value !== 'number' || !Number.isFinite(value)) {
      return `value for field "${field}" must be a number`;
    }
    return null;
  }

  return `unknown field "${field}"`;
}

export function validateRules(rules: SmartRules): { field: string; message: string }[] {
  const list = 'all' in rules ? rules.all : rules.any;
  const errors: { field: string; message: string }[] = [];
  list.forEach((rule, index) => {
    const message = validateRuleValue(rule);
    if (message) errors.push({ field: `rules[${index}].value`, message });
  });
  return errors;
}

export const loginRequestSchema = z
  .object({
    email: z.string().email(),
    password: z.string().min(1).max(512),
    deviceId: uuid.optional(),
    deviceName: z.string().max(100).optional(),
    platform: z.enum(PLATFORMS).optional(),
  })
  .strict();

export const refreshRequestSchema = z.object({ refreshToken: z.string().min(20).max(512) }).strict();

export const logoutRequestSchema = z
  .object({
    refreshToken: z.string().max(512).optional(),
    allDevices: z.boolean().optional(),
  })
  .strict();

export const trackPatchSchema = z
  .object({
    title: z.string().min(1).max(500).optional(),
    artist: z.string().min(1).max(300).optional(),
    albumArtist: z.string().min(1).max(300).optional(),
    album: z.string().min(1).max(500).optional(),
    trackNo: z.number().int().min(0).max(999).optional(),
    discNo: z.number().int().min(0).max(99).optional(),
    year: z.number().int().min(1000).max(9999).nullable().optional(),
    genreId: uuid.nullable().optional(),
  })
  .strict()
  .refine((value) => Object.keys(value).length > 0, { message: 'at least one field is required' });

/** `PATCH /genres/{genreId}`: `GenrePatch.name` is 1-120 characters (openapi.yaml). */
export const genrePatchSchema = z.object({ name: z.string().min(1).max(120) }).strict();

/**
 * `POST /tracks/delete`: the batch the client selected. 200 is `MAX_PAGE_SIZE` on purpose — one
 * selection is one confirmation and one request, and a cached page can never exceed it.
 * Duplicates collapse instead of being rejected: the same id twice is one deletion.
 */
export const tracksDeleteSchema = z
  .object({
    trackIds: z.array(uuid).min(1).max(200),
    deleteFiles: z.boolean().optional(),
  })
  .strict();

export const uploadInitSchema = z
  .object({
    filename: z
      .string()
      .min(1)
      .max(255)
      .regex(/^[^/\\]+$/, 'filename must not contain a path separator'),
    sizeBytes: z.number().int().min(1).max(2_147_483_648),
    sha256: z.string().regex(/^[a-f0-9]{64}$/).optional(),
    contentType: z.string().max(100).optional(),
    albumHint: z
      .object({
        album: z.string().max(300).optional(),
        albumArtist: z.string().max(300).optional(),
        year: z.number().int().min(1000).max(9999).optional(),
      })
      .strict()
      .optional(),
  })
  .strict();

export const completeUploadSchema = z
  .object({ sha256: z.string().regex(/^[a-f0-9]{64}$/).optional() })
  .strict();

export const playlistCreateSchema = z
  .object({
    name: z.string().min(1).max(200),
    description: z.string().max(1000).nullable().optional(),
    isSmart: z.boolean().optional(),
    rules: smartRulesSchema.optional(),
  })
  .strict()
  .superRefine((value, ctx) => {
    if (value.isSmart === true && !value.rules) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['rules'],
        message: 'rules are required when isSmart is true',
      });
    }
    if (value.isSmart !== true && value.rules) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['rules'],
        message: 'rules may only be provided when isSmart is true',
      });
    }
    if (value.rules) {
      for (const error of validateRules(value.rules)) {
        ctx.addIssue({ code: z.ZodIssueCode.custom, path: [error.field], message: error.message });
      }
    }
  });

export const playlistPatchSchema = z
  .object({
    name: z.string().min(1).max(200).optional(),
    description: z.string().max(1000).nullable().optional(),
    rules: smartRulesSchema.optional(),
  })
  .strict()
  .refine((value) => Object.keys(value).length > 0, { message: 'at least one field is required' })
  .superRefine((value, ctx) => {
    if (value.rules) {
      for (const error of validateRules(value.rules)) {
        ctx.addIssue({ code: z.ZodIssueCode.custom, path: [error.field], message: error.message });
      }
    }
  });

export const playlistItemsAddSchema = z
  .object({
    trackIds: z.array(uuid).min(1).max(500),
    position: z.number().int().min(0).optional(),
  })
  .strict();

export const playlistItemsReplaceSchema = z
  .object({
    itemIds: z.array(uuid).min(1).max(5000),
  })
  .strict()
  .refine((value) => new Set(value.itemIds).size === value.itemIds.length, {
    message: 'itemIds must not contain duplicates',
    path: ['itemIds'],
  });

export const playbackEventSchema = z
  .object({
    eventId: uuid,
    deviceId: uuid,
    trackId: uuid,
    startedAt: isoOffset,
    msPlayed: z.number().int().min(0).max(14_400_000),
    positionMs: z.number().int().min(0).max(14_400_000).optional(),
    completed: z.boolean(),
    source: z.enum(PLAYBACK_SOURCES),
  })
  .strict();

export const playbackEventBatchSchema = z
  .object({ events: z.array(playbackEventSchema).min(1).max(100) })
  .strict();

const limitSchema = z.coerce.number().int().min(1).max(MAX_PAGE_SIZE).default(DEFAULT_PAGE_SIZE);
const cursorSchema = z
  .string()
  .regex(/^[A-Za-z0-9_-]{8,512}$/)
  .optional();
const sortSchema = (fields: readonly string[], fallback: string) =>
  z
    .string()
    .regex(new RegExp(`^-?(${fields.join('|')})$`))
    .default(fallback);

export const trackSortFields = [
  'title',
  'artist',
  'album',
  'year',
  'durationMs',
  'playCount',
  'addedAt',
] as const;

export const trackQuerySchema = z.object({
  limit: limitSchema,
  cursor: cursorSchema,
  sort: sortSchema(trackSortFields, 'title'),
  albumId: uuid.optional(),
  artistId: uuid.optional(),
  albumArtistId: uuid.optional(),
  genreId: uuid.optional(),
  codec: z.enum(CODECS).optional(),
  metadataConfidence: z.enum(METADATA_CONFIDENCES).optional(),
  year: z.coerce.number().int().min(1000).max(9999).optional(),
  fromYear: z.coerce.number().int().min(1000).max(9999).optional(),
  toYear: z.coerce.number().int().min(1000).max(9999).optional(),
  addedAfter: isoUtc.optional(),
  addedBefore: isoUtc.optional(),
});

export const albumQuerySchema = z.object({
  limit: limitSchema,
  cursor: cursorSchema,
  sort: sortSchema(['title', 'artist', 'year', 'addedAt'], 'title'),
  artistId: uuid.optional(),
  year: z.coerce.number().int().min(1000).max(9999).optional(),
  addedAfter: isoUtc.optional(),
});

export const artistQuerySchema = z.object({
  limit: limitSchema,
  cursor: cursorSchema,
  sort: sortSchema(['title'], 'title'),
});

export const genreQuerySchema = z.object({
  limit: limitSchema,
  cursor: cursorSchema,
  sort: sortSchema(['title'], 'title'),
});

const relatedArtistLimitSchema = z.coerce
  .number()
  .int()
  .min(1)
  .max(MAX_RELATED_ARTIST_LIMIT)
  .default(DEFAULT_RELATED_ARTIST_LIMIT);

/** `GET /artists/{artistId}/related` — relevance-ranked, no cursor. */
export const relatedArtistQuerySchema = z.object({ limit: relatedArtistLimitSchema });

export const playlistQuerySchema = z.object({
  limit: limitSchema,
  cursor: cursorSchema,
  sort: sortSchema(['title', 'addedAt'], 'title'),
});

export const collectionQuerySchema = playlistQuerySchema;

export const playlistItemQuerySchema = z.object({
  limit: limitSchema,
  cursor: cursorSchema,
});

/**
 * Window shared by the `stats.detail` rankings (`openapi.yaml` `StatsFrom`/`StatsTo`/
 * `StatsSort`): `[from, to)` over play-event starts, ranked by one metric descending.
 * An inverted or empty window is a query error (400 on GETs), never an empty page.
 */
export const STATS_SORT_FIELDS = ['playCount', 'lastPlayedAt', 'totalMsPlayed'] as const;
export type StatsSortField = (typeof STATS_SORT_FIELDS)[number];

export const statsQuerySchema = z
  .object({
    from: isoUtc.optional(),
    to: isoUtc.optional(),
    sort: z.enum(STATS_SORT_FIELDS).default('playCount'),
    limit: limitSchema,
  })
  .superRefine((value, ctx) => {
    if (value.from !== undefined && value.to !== undefined && Date.parse(value.to) <= Date.parse(value.from)) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['to'],
        message: 'to must be after from',
      });
    }
  });

export const yearInReviewQuerySchema = z.object({
  year: z.coerce.number().int().min(1000).max(9999).optional(),
});

export const playbackResumeQuerySchema = z.object({
  deviceId: uuid.optional(),
  trackId: uuid.optional(),
  limit: limitSchema,
});

/**
 * `GET /imports?ids=` — the batch poll the upload engine uses instead of one
 * request per importing row. The wire form is one comma-separated value
 * (`style: form`, `explode: false` in `openapi.yaml`), which is what the query
 * string parser hands us; the array is assembled here so the handler and the
 * repository only ever see ids.
 */
export const importIdsQuerySchema = z.object({
  ids: z
    .string()
    .transform((value) => value.split(','))
    .pipe(
      z
        .array(uuid)
        .min(1)
        .max(MAX_IMPORT_BATCH)
        .refine((value) => new Set(value).size === value.length, {
          message: 'ids must not contain duplicates',
        }),
    ),
});

/**
 * `POST /library/organise/apply` is deliberately not idempotent-but-forgiving:
 * moving the user's files needs an explicit `confirm: true`, and the dry-run is
 * a separate operation. The worker recomputes the plan, so this body names an
 * intention, not a frozen list of renames.
 */
export const organiseApplySchema = z.object({ confirm: z.literal(true) }).strict();

export const organisePlanQuerySchema = z.object({
  limit: z.coerce.number().int().min(1).max(500).default(100),
});

const recommendationLimitSchema = z.coerce
  .number()
  .int()
  .min(1)
  .max(MAX_RECOMMENDATION_LIMIT)
  .default(DEFAULT_RECOMMENDATION_LIMIT);

/** `GET /recommendations/radio` — the seed is a track, album or artist id plus its kind. */
export const recommendationRadioQuerySchema = z.object({
  seedType: z.enum(['track', 'album', 'artist']),
  seedId: uuid,
  limit: recommendationLimitSchema,
});

/** `GET /recommendations/forgotten` and `/recommendations/discovery`. */
export const recommendationQuerySchema = z.object({ limit: recommendationLimitSchema });

export const collectionTrackQuerySchema = trackQuerySchema.omit({
  albumId: true,
  artistId: true,
  albumArtistId: true,
  codec: true,
  metadataConfidence: true,
  fromYear: true,
  toYear: true,
  addedBefore: true,
});

/**
 * `GET /search` query string. `types` accepts the contract's `style: form, explode: true` form
 * (`types=tracks&types=albums`) and the comma-joined form, because both appear in the wild once
 * a client hand-writes a URL.
 */
const searchTypesSchema = z.preprocess((value) => {
  if (value === undefined || value === null || value === '') return undefined;
  const raw = Array.isArray(value) ? value.map(String) : [String(value)];
  return raw
    .flatMap((part) => part.split(','))
    .map((part) => part.trim())
    .filter((part) => part.length > 0);
}, z.array(z.enum(SEARCH_TYPES)).min(1).max(SEARCH_TYPES.length).default([...SEARCH_TYPES]));

export const searchQuerySchema = z
  .object({
    q: z.string().trim().min(1).max(200),
    types: searchTypesSchema,
    limit: z.coerce
      .number()
      .int()
      .min(1)
      .max(MAX_SEARCH_PAGE_SIZE)
      .default(DEFAULT_SEARCH_PAGE_SIZE),
    cursor: cursorSchema,
  })
  .refine((value) => new Set(value.types).size === value.types.length, {
    message: 'types must not contain duplicates',
    path: ['types'],
  })
  .refine((value) => value.cursor === undefined || value.types.length === 1, {
    message: 'cursor is only valid with exactly one value in types',
    path: ['cursor'],
  });

export const soulseekSearchRequestSchema = z
  .object({
    query: z.string().trim().min(1).max(SOULSEEK_MAX_QUERY_LENGTH),
  })
  .strict();

export const soulseekDownloadRequestSchema = z
  .object({
    searchId: uuid,
    resultId: z.string().regex(/^[a-f0-9]{32}$/),
  })
  .strict();

export const soulseekDownloadListQuerySchema = z.object({
  limit: z.coerce
    .number()
    .int()
    .min(1)
    .max(SOULSEEK_DOWNLOAD_LIMIT_MAX)
    .default(SOULSEEK_DOWNLOAD_LIMIT_DEFAULT),
});

export type PlaylistCreateInput = z.infer<typeof playlistCreateSchema>;
export type PlaylistPatch = z.infer<typeof playlistPatchSchema>;
export type PlaylistItemsAdd = z.infer<typeof playlistItemsAddSchema>;
export type PlaylistItemsReplace = z.infer<typeof playlistItemsReplaceSchema>;

/**
 * `POST /playlists/mutations`: a queued batch of playlist edits replayed once on reconnect
 * (ADR-0007, M3). Operations apply in array order inside one transaction; the batch as a
 * whole is keyed by the request `Idempotency-Key`. A `create_playlist` may carry a
 * client-generated `clientId` that later operations in the same batch use instead of
 * `playlistId`.
 */
export const playlistMutationSchema = z.discriminatedUnion('type', [
  z
    .object({
      type: z.literal('create_playlist'),
      clientId: uuid.optional(),
      playlist: playlistCreateSchema,
    })
    .strict(),
  z
    .object({ type: z.literal('patch_playlist'), playlistId: uuid, playlist: playlistPatchSchema })
    .strict(),
  z
    .object({
      type: z.literal('add_items'),
      playlistId: uuid,
      trackIds: z.array(uuid).min(1).max(500),
      position: z.number().int().min(0).optional(),
    })
    .strict(),
  z
    .object({
      type: z.literal('replace_items'),
      playlistId: uuid,
      itemIds: z.array(uuid).min(1).max(5000),
    })
    .strict(),
  z
    .object({ type: z.literal('remove_item'), playlistId: uuid, itemId: uuid })
    .strict(),
  z.object({ type: z.literal('delete_playlist'), playlistId: uuid }).strict(),
]);

export const playlistMutationReplaySchema = z
  .object({ operations: z.array(playlistMutationSchema).min(1).max(100) })
  .strict()
  .superRefine((value, ctx) => {
    const seen = new Set<string>();
    value.operations.forEach((operation, index) => {
      if (operation.type === 'replace_items' && new Set(operation.itemIds).size !== operation.itemIds.length) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ['operations', index, 'itemIds'],
          message: 'itemIds must not contain duplicates',
        });
      }
      if (operation.type !== 'create_playlist' || !operation.clientId) return;
      if (seen.has(operation.clientId)) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ['operations', index, 'clientId'],
          message: 'clientId must be unique within the batch',
        });
      }
      seen.add(operation.clientId);
    });
  });

export type PlaylistMutation = z.infer<typeof playlistMutationSchema>;
export type PlaylistMutationReplay = z.infer<typeof playlistMutationReplaySchema>;
export type PlaylistMutationResult = Schema['PlaylistMutationResult'];
export type PlaylistMutationReplayResult = Schema['PlaylistMutationReplayResult'];
export type TracksDelete = z.infer<typeof tracksDeleteSchema>;
export type PlaybackEventBatch = z.infer<typeof playbackEventBatchSchema>;
export type ImportWarning = Schema['ImportWarning'];
export type ImportError = Schema['ImportError'];
export type ImportJobList = Schema['ImportJobList'];
export type OrganisePlan = Schema['OrganisePlan'];
export type OrganiseApplyAccepted = Schema['OrganiseApplyAccepted'];
export type OrganiseApplyInput = z.infer<typeof organiseApplySchema>;
export type OrganisePlanQuery = z.infer<typeof organisePlanQuerySchema>;

export type TrackQuery = z.infer<typeof trackQuerySchema>;
export type AlbumQuery = z.infer<typeof albumQuerySchema>;
export type ArtistQuery = z.infer<typeof artistQuerySchema>;
export type GenreQuery = z.infer<typeof genreQuerySchema>;
export type PlaylistQuery = z.infer<typeof playlistQuerySchema>;
export type PlaylistItemQuery = z.infer<typeof playlistItemQuerySchema>;
export type StatsQuery = z.infer<typeof statsQuerySchema>;
export type YearInReviewQuery = z.infer<typeof yearInReviewQuerySchema>;
export type PlaybackResumeQuery = z.infer<typeof playbackResumeQuerySchema>;
export type CollectionTrackQuery = z.infer<typeof collectionTrackQuerySchema>;
export type ImportIdsQuery = z.infer<typeof importIdsQuerySchema>;
export type SearchQuery = z.infer<typeof searchQuerySchema>;
export type SoulseekSearchRequest = z.infer<typeof soulseekSearchRequestSchema>;
export type SoulseekDownloadRequest = z.infer<typeof soulseekDownloadRequestSchema>;
export type SoulseekDownloadListQuery = z.infer<typeof soulseekDownloadListQuerySchema>;
export type RecommendationRadioQuery = z.infer<typeof recommendationRadioQuerySchema>;
export type RecommendationQuery = z.infer<typeof recommendationQuerySchema>;
export type RelatedArtistQuery = z.infer<typeof relatedArtistQuerySchema>;

export function formatZodIssues(error: z.ZodError): { path: string; message: string }[] {
  return error.issues.map((issue) => ({
    path: issue.path.length ? issue.path.join('.') : '(root)',
    message: issue.message,
  }));
}

export * from './ipc.js';
export * from './log-events.js';
