import { createHash } from 'node:crypto';
import { createReadStream, createWriteStream } from 'node:fs';
import { copyFile, mkdir, open, readdir, rename, rm, stat, unlink } from 'node:fs/promises';
import { dirname, join, relative, sep } from 'node:path';
import type { AppConfig } from '@berrydisco/config';
import type { JobEnvelope, QueueName, Sql, Tx } from '@berrydisco/db';
import type { SoulseekClient } from '@berrydisco/soulseek';
import { findTrackIdByContentHash, uuidv7 } from '@berrydisco/db';
import type { ImportWarning, LogEvent } from '@berrydisco/contracts';
import {
  canonicalRelativePath,
  detectAudio,
  extensionOf,
  isAllowedExtension,
  normalizeGenreKey,
  normalizeNameKey,
  resolveLibraryPath,
  cleanDisplayName,
  sha256File,
  slugify,
  sortName,
  UnsupportedCodecError,
} from '@berrydisco/fs';
import { DamagedFileError, ensureImportableAudio } from './audio-integrity.js';
import { parseTrack, preflightTrackLimits, type AlbumHint } from './metadata.js';
import { enqueueDerivative } from './transcode.js';

export interface WorkerLogger {
  info: (obj: object, msg?: string) => void;
  warn: (obj: object, msg?: string) => void;
  error: (obj: object, msg?: string) => void;
}

export interface WorkerContext {
  sql: Sql;
  config: AppConfig;
  libraryRoot: string;
  derivedRoot: string;
  inboxRoot: string;
  logger: WorkerLogger;
  /** slskd client when SOULSEEK_ENABLED is true, unless a test injected a fake (ADR-0031). */
  soulseek?: SoulseekClient;
  /**
   * Enqueue a follow-up job (`media.derivative` after an import or scan). Optional so a unit test
   * or a CLI path can construct a context without a pg-boss instance; the worker wires it to
   * `boss.send` (ADR-0021).
   */
  enqueue?: (queue: QueueName, data: JobEnvelope) => Promise<unknown>;
}

interface UploadRow {
  id: string;
  original_filename: string;
  declared_size: number | string;
  chunk_count: number;
  sha256_declared: string | null;
  sha256_actual: string | null;
  album_hint: unknown;
}

interface ImportRow {
  id: string;
  upload_id: string | null;
  status: string;
}

interface IndexResult {
  trackId: string;
  warnings: ImportWarning[];
  status: 'succeeded' | 'partial';
  reused: boolean;
  codec: string;
  bytes: number;
}

/** Best-effort codec name for `import.started`, before the header is parsed. */
function codecHint(filename: string): string {
  switch (extensionOf(filename)) {
    case 'flac':
      return 'flac';
    case 'mp3':
      return 'mp3';
    case 'm4a':
      return 'aac';
    case 'aac':
      return 'aac';
    case 'ogg':
      return 'vorbis';
    case 'opus':
      return 'opus';
    case 'wav':
      return 'pcm';
    case 'aiff':
      return 'aiff';
    case 'wma':
      return 'wma';
    case 'ape':
      return 'ape';
    case 'dsf':
      return 'dsd';
    default:
      return extensionOf(filename) || 'unknown';
  }
}

async function readHeader(path: string, bytes = 4096): Promise<Buffer> {
  const handle = await open(path, 'r');
  try {
    const buffer = Buffer.alloc(bytes);
    const { bytesRead } = await handle.read(buffer, 0, bytes, 0);
    return buffer.subarray(0, bytesRead);
  } finally {
    await handle.close();
  }
}

/** Minimum spacing between two `import_jobs.progress` writes during assembly. */
const PROGRESS_WRITE_INTERVAL_MS = 250;

export async function assembleUpload(
  ctx: WorkerContext,
  upload: UploadRow,
  onProgress?: (progress: number, final: boolean) => Promise<void>,
): Promise<{ path: string; sha256: string; size: number }> {
  const dir = join(ctx.inboxRoot, upload.id);
  const target = join(dir, 'assembled.bin');
  await mkdir(dir, { recursive: true });
  const out = createWriteStream(target, { flags: 'w', mode: 0o640 });
  const hash = createHash('sha256');
  let size = 0;
  try {
    for (let index = 0; index < upload.chunk_count; index += 1) {
      const chunkPath = join(dir, `${index}.part`);
      const stream = createReadStream(chunkPath);
      for await (const chunk of stream) {
        const buffer = chunk as Buffer;
        size += buffer.length;
        hash.update(buffer);
        if (!out.write(buffer)) {
          await new Promise<void>((resolve, reject) => {
            const onDrain = () => {
              out.off('error', onError);
              resolve();
            };
            const onError = (error: Error) => {
              out.off('drain', onDrain);
              reject(error);
            };
            out.once('drain', onDrain);
            out.once('error', onError);
          });
        }
      }
      await onProgress?.(
        20 + Math.round(((index + 1) / upload.chunk_count) * 20),
        index + 1 === upload.chunk_count,
      );
    }
    await new Promise<void>((resolve, reject) => {
      const onFinish = () => {
        out.off('error', onError);
        resolve();
      };
      const onError = (error: Error) => {
        out.off('finish', onFinish);
        reject(error);
      };
      out.once('finish', onFinish);
      out.once('error', onError);
      out.end();
    });
  } catch (error) {
    out.destroy();
    await rm(target, { force: true });
    throw error;
  }
  return { path: target, sha256: hash.digest('hex'), size };
}

async function moveFile(source: string, destination: string): Promise<void> {
  try {
    await rename(source, destination);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'EXDEV') throw error;
    await copyFile(source, destination);
    await unlink(source);
  }
}

function baseRelativePath(parsed: Awaited<ReturnType<typeof parseTrack>>): string {
  // One definition of the canonical tree, shared with `organise library`
  // (`packages/fs/src/organise.ts`): an import must not create a path organise
  // would immediately rewrite.
  return canonicalRelativePath({
    albumArtist: parsed.albumArtist,
    album: parsed.album,
    title: parsed.title,
    trackNo: parsed.trackNo,
    discNo: parsed.discNo,
    extension: parsed.detected.extension,
  });
}

function candidatePath(base: string, sha256: string, attempt: number): string {
  if (attempt === 0) return base;
  if (attempt > 50) {
    const dot = base.lastIndexOf('.');
    return `${base.slice(0, dot)} ${sha256.slice(0, 8)}${base.slice(dot)}`;
  }
  const dot = base.lastIndexOf('.');
  return `${base.slice(0, dot)} (${attempt + 1})${base.slice(dot)}`;
}

async function chooseDestination(
  ctx: WorkerContext,
  base: string,
  sha256: string,
): Promise<{ relativePath: string; absolutePath: string; exists: boolean }> {
  for (let attempt = 0; attempt <= 51; attempt += 1) {
    const relativePath = candidatePath(base, sha256, attempt);
    // Build the path from sanitised segments, create the parent, then run the
    // symlink/traversal check on a directory that now exists.
    const tentative = join(ctx.libraryRoot, relativePath);
    await mkdir(dirname(tentative), { recursive: true });
    const absolutePath = await resolveLibraryPath(ctx.libraryRoot, relativePath);
    try {
      const info = await stat(absolutePath);
      if (!info.isFile()) continue;
      const existingSha = await sha256File(absolutePath);
      if (existingSha === sha256) return { relativePath, absolutePath, exists: true };
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') {
        return { relativePath, absolutePath, exists: false };
      }
      throw error;
    }
  }
  throw new Error('library_path_collision');
}

async function upsertArtist(tx: Tx, rawName: string): Promise<{ id: string; name: string }> {
  const name = cleanDisplayName(rawName, 'Unknown Artist', 300);
  const key = normalizeNameKey(name);
  const existing = await tx<{ id: string; name: string }[]>`
    SELECT id, name FROM artists WHERE name_key = ${key} LIMIT 1
  `;
  if (existing[0]) return existing[0];
  const id = uuidv7();
  await tx`
    INSERT INTO artists (id, name, name_key, sort_name)
    VALUES (${id}, ${name}, ${key}, ${sortName(name)})
    ON CONFLICT (name_key) DO NOTHING
  `;
  const row = await tx<{ id: string; name: string }[]>`
    SELECT id, name FROM artists WHERE name_key = ${key} LIMIT 1
  `;
  return row[0] ?? { id, name };
}

async function upsertAlbum(
  tx: Tx,
  albumArtistId: string,
  titleRaw: string,
  year: number | null,
  coverSha256: string | null,
): Promise<string> {
  const title = cleanDisplayName(titleRaw, 'Unknown Album', 500);
  const key = normalizeNameKey(title);
  const rows = await tx<{ id: string }[]>`
    INSERT INTO albums (id, album_artist_id, title, title_key, year, cover_sha256)
    VALUES (${uuidv7()}, ${albumArtistId}, ${title}, ${key}, ${year}, ${coverSha256})
    ON CONFLICT (album_artist_id, title_key) DO UPDATE SET
      year = COALESCE(albums.year, EXCLUDED.year),
      cover_sha256 = COALESCE(albums.cover_sha256, EXCLUDED.cover_sha256)
    RETURNING id
  `;
  if (!rows[0]) throw new Error('album_upsert_failed');
  return rows[0].id;
}

async function resolveGenre(tx: Tx, rawGenre: string | null): Promise<string | null> {
  if (!rawGenre) return null;
  const key = normalizeGenreKey(rawGenre);
  if (!key) return null;

  const alias = await tx<{ genre_id: string }[]>`
    SELECT genre_id FROM genre_aliases WHERE alias_key = ${key} LIMIT 1
  `;
  if (alias[0]) return alias[0].genre_id;

  const slug = slugify(rawGenre);
  const existing = await tx<{ id: string }[]>`
    SELECT id FROM genres WHERE slug = ${slug} LIMIT 1
  `;
  let genreId = existing[0]?.id;
  if (!genreId) {
    genreId = uuidv7();
    await tx`
      INSERT INTO genres (id, slug, name)
      VALUES (${genreId}, ${slug}, ${rawGenre.trim()})
      ON CONFLICT (slug) DO NOTHING
    `;
    const row = await tx<{ id: string }[]>`
      SELECT id FROM genres WHERE slug = ${slug} LIMIT 1
    `;
    genreId = row[0]?.id ?? genreId;
  }
  await tx`
    INSERT INTO genre_aliases (alias_key, genre_id)
    VALUES (${key}, ${genreId})
    ON CONFLICT (alias_key) DO NOTHING
  `;
  return genreId;
}

async function indexFile(
  ctx: WorkerContext,
  sourcePath: string,
  sha256: string,
  filename: string,
  hint: AlbumHint,
  mode: 'move' | 'in-place',
  options: {
    /** The caller already resolved this digest and found no track (saves one SELECT). */
    duplicateChecked?: boolean;
    /** Size of the file being indexed, when the caller counted the bytes already. */
    sizeBytes?: number;
  } = {},
): Promise<IndexResult> {
  if (!options.duplicateChecked) {
    const duplicate = await findTrackIdByContentHash(ctx.sql, sha256);
    if (duplicate) {
      if (mode === 'move') await rm(sourcePath, { force: true });
      return {
        trackId: duplicate,
        warnings: [],
        status: 'succeeded',
        reused: true,
        codec: 'unknown',
        bytes: options.sizeBytes ?? 0,
      };
    }
  }

  const header = await readHeader(sourcePath);
  const parsed = await parseTrack(sourcePath, filename, header, ctx.derivedRoot, hint, {
    allowTranscodeCodecs: ctx.config.TRANSCODE_ENABLED,
    maxDurationSec: ctx.config.maxTrackDurationSec,
  });

  let relativePath: string;
  let destination: string;
  let moved = false;
  if (mode === 'move') {
    const chosen = await chooseDestination(ctx, baseRelativePath(parsed), sha256);
    relativePath = chosen.relativePath;
    destination = chosen.absolutePath;
    if (chosen.exists) {
      await rm(sourcePath, { force: true });
    } else {
      await moveFile(sourcePath, destination);
      moved = true;
    }
  } else {
    relativePath = relative(ctx.libraryRoot, sourcePath).split(sep).join('/');
    destination = sourcePath;
  }

  try {
    const fileSize = options.sizeBytes ?? (await stat(destination)).size;
    const trackId = await ctx.sql.begin(async (tx) => {
      const albumArtist = await upsertArtist(tx, parsed.albumArtist);
      const artist = await upsertArtist(tx, parsed.artist);
      const albumId = await upsertAlbum(
        tx,
        albumArtist.id,
        parsed.album,
        parsed.year,
        parsed.coverSha256,
      );
      const genreId = await resolveGenre(tx, parsed.genre);

      // The track row and its artist link are one statement: the link can only exist
      // for a row this transaction just inserted, so a separate round trip added
      // nothing a `WITH` cannot express (and `track_artists` needed no result).
      const rows = await tx<{ inserted: boolean; id: string | null }[]>`
        WITH new_track AS (
          INSERT INTO tracks (
            id, album_id, genre_id, title, title_key, track_no, disc_no, duration_ms, year,
            codec, container, bitrate_kbps, bitrate_mode, sample_rate_hz, channels,
            metadata_confidence, file_path, sha256, file_size, search_doc
          )
          VALUES (
            ${uuidv7()}, ${albumId}, ${genreId}, ${parsed.title}, ${normalizeNameKey(parsed.title)},
            ${parsed.trackNo}, ${parsed.discNo}, ${parsed.durationMs}, ${parsed.year},
            ${parsed.codec}, ${parsed.container}, ${parsed.bitrateKbps}, ${parsed.bitrateMode},
            ${parsed.sampleRateHz}, ${parsed.channels}, ${parsed.metadataConfidence},
            ${relativePath}, ${sha256}, ${fileSize},
            to_tsvector(
              'simple',
              unaccent(${parsed.title} || ' ' || ${parsed.artist} || ' ' || ${parsed.album})
            )
          )
          ON CONFLICT (sha256) DO NOTHING
          RETURNING id
        ), linked AS (
          INSERT INTO track_artists (track_id, artist_id, position)
          SELECT id, ${artist.id}, 0 FROM new_track
          ON CONFLICT DO NOTHING
        )
        SELECT EXISTS (SELECT 1 FROM new_track) AS inserted,
               (SELECT id FROM new_track) AS id
      `;
      const landing = rows[0];

      if (!landing?.inserted || landing.id === null) {
        // Another writer won the digest between the check above and this insert. Its
        // row owns the bytes; the copy this job moved in would be an orphan with no
        // `tracks` row pointing at it.
        if (moved) await rm(destination, { force: true });
        const existing = await tx<{ id: string }[]>`
          SELECT id FROM tracks WHERE sha256 = ${sha256} LIMIT 1
        `;
        if (!existing[0]) {
          const historical = await tx<{ id: string }[]>`
            SELECT track_id AS id FROM track_content_hashes WHERE sha256 = ${sha256} LIMIT 1
          `;
          if (!historical[0]) throw new Error('track_insert_failed');
          return historical[0].id;
        }
        return existing[0].id;
      }

      return landing.id;
    });

    const result: IndexResult = {
      trackId,
      warnings: parsed.warnings,
      status: parsed.warnings.length > 0 ? 'partial' : 'succeeded',
      reused: false,
      codec: parsed.codec,
      bytes: fileSize,
    };
    // The derivative is a follow-up job, not part of the import: a slow encode must not hold the
    // import (AC-07) and a failed one must not fail a track that is already indexed (ADR-0021).
    await enqueueDerivative(ctx, trackId, parsed.codec);
    return result;
  } catch (error) {
    if (moved) await rm(destination, { force: true }).catch(() => undefined);
    throw error;
  }
}

function errorCodeFor(error: unknown): {
  code: 'unsupported_codec' | 'file_damaged' | 'import_failed';
  message: string;
} {
  if (error instanceof UnsupportedCodecError) {
    return { code: 'unsupported_codec', message: error.message };
  }
  if (error instanceof DamagedFileError) {
    return { code: 'file_damaged', message: 'The file is damaged and could not be repaired.' };
  }
  const message = error instanceof Error ? error.message : 'Import failed';
  if (message.startsWith('unsupported_codec:')) {
    const codec = message.split(':')[1] ?? 'unknown';
    return {
      code: 'unsupported_codec',
      message: `${codec} is not supported by this server; the transcode cache is disabled (TRANSCODE_ENABLED).`,
    };
  }
  if (message === 'track_too_long') {
    return { code: 'import_failed', message: 'The track exceeds limits.maxTrackDurationSec.' };
  }
  if (message === 'sample_rate_too_high') {
    return { code: 'import_failed', message: 'The sample rate exceeds 768 kHz.' };
  }
  if (message === 'channels_unsupported') {
    return { code: 'import_failed', message: 'The track has more than 8 channels.' };
  }
  if (message === 'parse_timeout') {
    return { code: 'import_failed', message: 'Reading the file metadata timed out.' };
  }
  return { code: 'import_failed', message: 'The file could not be imported.' };
}

export async function importUpload(
  ctx: WorkerContext,
  importId: string,
  uploadId: string,
  retryCount: number,
  retryLimit: number,
  jobId: string | null = null,
): Promise<void> {
  const imports = await ctx.sql<ImportRow[]>`
    SELECT id, upload_id, status FROM import_jobs WHERE id = ${importId}
  `;
  const job = imports[0];
  if (!job) {
    ctx.logger.warn({ importId }, 'import job not found');
    return;
  }
  if (job.status === 'succeeded' || job.status === 'partial') return;

  const uploads = await ctx.sql<UploadRow[]>`
    SELECT id, original_filename, declared_size, chunk_count, sha256_declared, sha256_actual, album_hint
    FROM uploads WHERE id = ${uploadId}
  `;
  const upload = uploads[0];
  if (!upload) {
    await ctx.sql`
      UPDATE import_jobs
      SET status = 'failed', progress = 100, error_code = 'import_failed',
          error_message = 'The upload session no longer exists.', finished_at = now()
      WHERE id = ${importId}
    `;
    ctx.logger.error(
      {
        event: 'import.failed' satisfies LogEvent,
        importId,
        jobId,
        errorCode: 'import_failed',
        attempt: retryCount + 1,
      },
      'import failed',
    );
    return;
  }

  const startedAt = performance.now();
  await ctx.sql`
    UPDATE import_jobs
    SET status = 'running', progress = 10, started_at = COALESCE(started_at, now()),
        attempts = attempts + 1
    WHERE id = ${importId}
  `;

  ctx.logger.info(
    {
      event: 'import.started' satisfies LogEvent,
      importId,
      jobId,
      codec: codecHint(upload.original_filename),
      bytes: Number(upload.declared_size),
    },
    'import.started',
  );

  const inbox = join(ctx.inboxRoot, upload.id);
  let repairedPath: string | null = null;
  try {
    const knownSha = upload.sha256_actual ?? upload.sha256_declared;
    if (knownSha) {
      const existing = await findTrackIdByContentHash(ctx.sql, knownSha);
      if (existing) {
        await finish(ctx, importId, 'succeeded', existing, []);
        ctx.logger.info(
          {
            event: 'import.succeeded' satisfies LogEvent,
            importId,
            jobId,
            trackId: existing,
            codec: codecHint(upload.original_filename),
            bytes: Number(upload.declared_size),
            durationMs: Math.round(performance.now() - startedAt),
          },
          'import.succeeded',
        );
        await rm(inbox, { recursive: true, force: true });
        return;
      }
    }

    // One progress row per chunk made assembly the most statement-heavy step of an
    // import (6 chunks became 6 UPDATEs, so 500 files became 3 000). The bar only has
    // to move, not to record every chunk, so writes are rate-limited and the final
    // chunk is always written.
    let progressWrittenAt = 0;
    const writeProgress = async (progress: number, final = false): Promise<void> => {
      const now = Date.now();
      if (!final && now - progressWrittenAt < PROGRESS_WRITE_INTERVAL_MS) return;
      progressWrittenAt = now;
      await ctx.sql`
        UPDATE import_jobs SET progress = ${progress} WHERE id = ${importId} AND status = 'running'
      `;
    };

    const assembled = await assembleUpload(ctx, upload, writeProgress);

    if (knownSha && knownSha !== assembled.sha256) {
      throw new Error('checksum_mismatch');
    }
    await writeProgress(45, true);

    const header = await readHeader(assembled.path);
    const detected = detectAudio(upload.original_filename, header, {
      allowTranscodeCodecs: ctx.config.TRANSCODE_ENABLED,
    });
    // Check duration/rate/channel limits from metadata before spending a full decode on the
    // file: an over-limit upload is a parse-limit failure, not a decode timeout or damage.
    await preflightTrackLimits(assembled.path, ctx.config.maxTrackDurationSec);
    const importable = await ensureImportableAudio({
      source: assembled.path,
      container: detected.container,
      codec: detected.codec,
      binary: ctx.config.ffmpegPath || 'ffmpeg',
      threads: ctx.config.MEDIA_THREADS,
      maxDurationSec: ctx.config.maxTrackDurationSec,
      sha256: assembled.sha256,
      size: assembled.size,
    });
    let sourcePath = assembled.path;
    let sourceSha256 = assembled.sha256;
    let sourceSize = assembled.size;
    let duplicateChecked = knownSha !== null;
    if (importable.repaired) {
      // A repaired FLAC has a new digest and size; the duplicate lookup must run on those bytes
      // and the original staged file is no longer the payload (ADR-0025).
      sourcePath = importable.path;
      sourceSha256 = importable.sha256;
      sourceSize = importable.size;
      duplicateChecked = false;
      repairedPath = importable.path;
      await rm(assembled.path, { force: true });
    }

    const hint = (upload.album_hint ?? {}) as AlbumHint;
    const result = await indexFile(
      ctx,
      sourcePath,
      sourceSha256,
      upload.original_filename,
      hint,
      'move',
      // The digest was resolved above (or re-resolved on a repaired file), and the
      // transaction's `ON CONFLICT` covers the window since; `sourceSize` is the byte
      // count of the file being indexed (assembled or repaired).
      { duplicateChecked, sizeBytes: sourceSize },
    );
    repairedPath = null;
    await finish(ctx, importId, result.status, result.trackId, result.warnings);
    ctx.logger.info(
      {
        event: 'import.succeeded' satisfies LogEvent,
        importId,
        jobId,
        trackId: result.trackId,
        codec: result.codec,
        bytes: result.bytes,
        durationMs: Math.round(performance.now() - startedAt),
      },
      'import.succeeded',
    );
    await rm(inbox, { recursive: true, force: true });
  } catch (error) {
    if (repairedPath) {
      await rm(repairedPath, { force: true }).catch(() => undefined);
      repairedPath = null;
    }
    const { code, message } = errorCodeFor(error);
    const reason = error instanceof Error ? error.message : '';
    const nonRetryable =
      code === 'unsupported_codec' ||
      code === 'file_damaged' ||
      reason === 'checksum_mismatch' ||
      reason === 'track_too_long' ||
      reason === 'sample_rate_too_high' ||
      reason === 'channels_unsupported' ||
      reason === 'library_path_collision';
    const terminal = nonRetryable || retryCount >= retryLimit;
    if (terminal) {
      await finish(ctx, importId, 'failed', null, [], code, message);
      await rm(inbox, { recursive: true, force: true });
      ctx.logger.error(
        {
          event: 'import.failed' satisfies LogEvent,
          importId,
          jobId,
          errorCode: code,
          attempt: retryCount + 1,
          err: error,
        },
        'import failed',
      );
    } else {
      await ctx.sql`
        UPDATE import_jobs SET status = 'queued', progress = 0 WHERE id = ${importId}
      `;
      ctx.logger.warn({ importId, err: error, retryCount }, 'import will be retried');
      throw error;
    }
  }
}

async function finish(
  ctx: WorkerContext,
  importId: string,
  status: 'succeeded' | 'failed' | 'partial',
  trackId: string | null,
  warnings: ImportWarning[],
  errorCode: string | null = null,
  errorMessage: string | null = null,
): Promise<void> {
  await ctx.sql`
    UPDATE import_jobs
    SET status = ${status}, progress = 100, track_id = ${trackId},
        warnings = ${ctx.sql.json(warnings as never)},
        error_code = ${errorCode}, error_message = ${errorMessage}, finished_at = now()
    WHERE id = ${importId}
  `;
}

export interface ScanResult {
  imported: number;
  skipped: number;
  removed: number;
  errors: { path: string; message: string }[];
}

export async function scanLibrary(
  ctx: WorkerContext,
  root = ctx.libraryRoot,
): Promise<ScanResult> {
  const startedAt = performance.now();
  const result: ScanResult = { imported: 0, skipped: 0, removed: 0, errors: [] };
  const seen = new Set<string>();

  const walk = async (dir: string): Promise<void> => {
    const entries = await readdir(dir, { withFileTypes: true });
    for (const entry of entries) {
      const full = join(dir, entry.name);
      if (entry.isSymbolicLink()) {
        ctx.logger.warn({ path: relative(ctx.libraryRoot, full) }, 'scan.symlink_skipped');
        continue;
      }
      if (entry.isDirectory()) {
        await walk(full);
        continue;
      }
      if (!entry.isFile()) continue;
      if (!isAllowedExtension(entry.name, ctx.config.allowedCodecs)) continue;

      const relativePath = relative(ctx.libraryRoot, full).split(sep).join('/');
      const existing = await ctx.sql<{ id: string }[]>`
        SELECT id FROM tracks WHERE file_path = ${relativePath} LIMIT 1
      `;
      if (existing[0]) {
        seen.add(relativePath);
        result.skipped += 1;
        continue;
      }

      try {
        const sha256 = await sha256File(full);
        const duplicate = await findTrackIdByContentHash(ctx.sql, sha256);
        if (duplicate) {
          seen.add(relativePath);
          result.skipped += 1;
          continue;
        }
        await indexFile(ctx, full, sha256, entry.name, {}, 'in-place');
        seen.add(relativePath);
        result.imported += 1;
      } catch (error) {
        result.errors.push({
          path: relativePath,
          message: error instanceof Error ? error.message : 'scan_error',
        });
      }
    }
  };

  await walk(root);

  if (root === ctx.libraryRoot && result.errors.length === 0) {
    const tracks = await ctx.sql<{ id: string; file_path: string; album_id: string }[]>`
      SELECT id, file_path, album_id FROM tracks
    `;
    for (const track of tracks) {
      if (!seen.has(track.file_path)) {
        await ctx.sql.begin(async (tx) => {
          // `metadata_enrichments` has no FK/cascade (ADR-0024): clear the removed track's
          // cached lookup in the same transaction as the row it belongs to.
          await tx`
            DELETE FROM metadata_enrichments
            WHERE entity_type = 'track' AND entity_id = ${track.id}
          `;
          await tx`
            DELETE FROM metadata_enrichment_attempts
            WHERE entity_type = 'track' AND entity_id = ${track.id}
          `;
          await tx`DELETE FROM tracks WHERE id = ${track.id}`;
        });
        result.removed += 1;
      }
    }
    await ctx.sql`
      WITH removed AS (
        DELETE FROM albums WHERE NOT EXISTS (
          SELECT 1 FROM tracks t WHERE t.album_id = albums.id
        )
        RETURNING id
      ), cleared AS (
        DELETE FROM metadata_enrichments
        WHERE entity_type = 'album'
          AND entity_id IN (SELECT id FROM removed)
      ), cleared_attempts AS (
        DELETE FROM metadata_enrichment_attempts
        WHERE entity_type = 'album'
          AND entity_id IN (SELECT id FROM removed)
      )
      SELECT id FROM removed
    `;
  }

  if (result.imported > 0 || result.removed > 0) {
    await analyzeImportedTables(ctx.sql);
  }
  ctx.logger.info(
    {
      event: 'library.scan.done' satisfies LogEvent,
      root: relative(ctx.libraryRoot, root) || '.',
      added: result.imported,
      updated: 0,
      removed: result.removed,
      skipped: result.skipped,
      durationMs: Math.round(performance.now() - startedAt),
    },
    'library.scan.done',
  );
  return result;
}

/** Tables a bulk scan or organise rewrites row by row, leaving planner statistics stale (LOAD_TEST §7.2). */
export const BULK_TABLES = ['tracks', 'albums', 'artists', 'track_artists'] as const;

/** `ANALYZE` the bulk-touched tables so the planner sees the post-import row counts (LOAD_TEST §7.2). */
export async function analyzeImportedTables(sql: WorkerContext['sql']): Promise<void> {
  for (const table of BULK_TABLES) {
    // `table` comes only from the BULK_TABLES allow-list above, never from input.
    await sql.unsafe(`ANALYZE ${table}`);
  }
}

export { indexFile };
