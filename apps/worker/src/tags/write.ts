/**
 * Atomic tag write (ADR-0015).
 *
 * Executes a plan produced by `planFor()` into a temporary file in the same
 * directory, verifies the tags by reading them back, and only then renames over
 * the original. Nothing is ever written in place and the path never changes.
 */
import { createHash } from 'node:crypto';
import { constants } from 'node:fs';
import { chmod, chown, lstat, open, rename, unlink, type FileHandle } from 'node:fs/promises';
import { basename, dirname, join } from 'node:path';
import { parseFile } from 'music-metadata';
import type { PlanFormat, SourceReader, TagPlan, TagValues } from './plan.js';
import { tempSuffix, unsupported } from './plan.js';
import { planMp3 } from './id3.js';
import { planFlac } from './flac.js';
import { planMp4 } from './mp4.js';

const COPY_CHUNK_BYTES = 256 * 1024;

/** `NAME_MAX` on the filesystems this ships to; a path component above it fails with ENAMETOOLONG. */
export const NAME_MAX_BYTES = 255;

const TEMP_PREFIX = '.';
const TEMP_INFIX = '.berrydisco-';
const TEMP_EXTENSION = '.tmp';

export interface TagWriteResult {
  sha256: string;
  sizeBytes: number;
  format: PlanFormat;
}

/** A write-time failure with a stable code and a retry classification. */
export class TagWriteError extends Error {
  constructor(
    readonly code: string,
    readonly retryable: boolean,
    message: string,
  ) {
    super(message);
    this.name = 'TagWriteError';
  }
}

async function makeReader(handle: FileHandle, size: number): Promise<SourceReader> {
  return {
    size,
    read: async (start: number, length: number): Promise<Buffer> => {
      const bounded = Math.max(0, Math.min(length, size - start));
      if (bounded === 0) return Buffer.alloc(0);
      const buffer = Buffer.alloc(bounded);
      const { bytesRead } = await handle.read(buffer, 0, bounded, start);
      return buffer.subarray(0, bytesRead);
    },
  };
}

/**
 * Picks a writer by magic bytes, not by file extension: a `.mp3` that is really
 * a FLAC still has to be handled (or refused), and a renamed file must not be
 * corrupted by the wrong writer.
 */
export async function planFor(reader: SourceReader, values: TagValues): Promise<TagPlan> {
  const head = await reader.read(0, 12);
  const ascii = (start: number, end: number) => head.subarray(start, end).toString('latin1');
  if (ascii(0, 3) === 'ID3') return planMp3(reader, values);
  if (ascii(0, 4) === 'fLaC') return planFlac(reader, values);
  if (ascii(4, 8) === 'ftyp') return planMp4(reader, values);
  if (head.length >= 2 && head[0] === 0xff && (head[1]! & 0xe0) === 0xe0) {
    return planMp3(reader, values);
  }
  throw unsupported(
    'unsupported_container',
    'This container has no supported tag format; the edit stays in the index.',
  );
}

export function classifyFileError(error: unknown): TagWriteError {
  if (error instanceof TagWriteError) return error;
  const code = (error as NodeJS.ErrnoException | undefined)?.code ?? 'EUNKNOWN';
  const message = error instanceof Error ? error.message : 'The file could not be rewritten.';
  switch (code) {
    case 'ELOOP':
      return symlinkRefused();
    case 'EROFS':
    case 'EACCES':
    case 'EPERM':
      return new TagWriteError('read_only', false, 'The file or its directory is not writable.');
    case 'ENOSPC':
    case 'EDQUOT':
      return new TagWriteError('disk_full', false, 'The disk is full.');
    case 'ENOENT':
      return new TagWriteError('file_missing', false, 'The file no longer exists.');
    case 'EBUSY':
    case 'EAGAIN':
    case 'EINTR':
    case 'ETXTBSY':
    case 'EIO':
    case 'EMFILE':
    case 'ENFILE':
      return new TagWriteError(code.toLowerCase(), true, message);
    default:
      return new TagWriteError('write_failed', true, message);
  }
}

/**
 * A symlinked track is refused, terminally. `docs/SECURITY.md` and ADR-0015 §2 make symlinks
 * unsupported anywhere under `data/library`, and `packages/fs` opens library files with
 * `O_NOFOLLOW`. There is no dedicated `tagWriteError` value for this in `docs/api/openapi.yaml`;
 * `file_missing` is the honest one of the existing codes: the row's `file_path` no longer names
 * the regular file that was indexed. Adding `symlink_refused` would touch the OpenAPI document,
 * `docs/api/API.md` and the generated clients, which this change may not do.
 */
function symlinkRefused(): TagWriteError {
  return new TagWriteError(
    'file_missing',
    false,
    'The track is a symbolic link; symlinks are unsupported under the library root.',
  );
}

/**
 * Truncates a filename to `maxBytes` UTF-8 bytes without splitting a code point. A 240-byte
 * basename plus the `.`/`.berrydisco-<suffix>.tmp` wrapper used to exceed `NAME_MAX`, and
 * `open(…, 'wx')` then failed with `ENAMETOOLONG` — retried three times as `write_failed`
 * because it looked transient.
 */
export function truncateForTempName(name: string, maxBytes: number): string {
  if (maxBytes <= 0) return '';
  if (Buffer.byteLength(name) <= maxBytes) return name;
  let truncated = '';
  let used = 0;
  for (const character of name) {
    const size = Buffer.byteLength(character);
    if (used + size > maxBytes) break;
    truncated += character;
    used += size;
  }
  return truncated;
}

/**
 * `.<basename>.berrydisco-<suffix>.tmp` in the same directory (ADR-0015 §2), with the basename
 * shortened so the component always fits `NAME_MAX`.
 */
export function tempPathFor(path: string, suffix: string): string {
  const wrapperBytes = Buffer.byteLength(
    `${TEMP_PREFIX}${TEMP_INFIX}${suffix}${TEMP_EXTENSION}`,
  );
  const stem = truncateForTempName(basename(path), NAME_MAX_BYTES - wrapperBytes);
  const name = `${TEMP_PREFIX}${stem}${TEMP_INFIX}${suffix}${TEMP_EXTENSION}`;
  if (Buffer.byteLength(name) > NAME_MAX_BYTES) {
    throw new TagWriteError(
      'write_failed',
      false,
      'The temporary file name would exceed the filesystem limit.',
    );
  }
  return join(dirname(path), name);
}

async function copyRange(
  source: FileHandle,
  destination: FileHandle,
  start: number,
  end: number,
  hash: ReturnType<typeof createHash>,
): Promise<number> {
  let offset = start;
  let written = 0;
  while (offset < end) {
    const length = Math.min(COPY_CHUNK_BYTES, end - offset);
    const buffer = Buffer.alloc(length);
    const { bytesRead } = await source.read(buffer, 0, length, offset);
    if (bytesRead === 0) {
      throw new TagWriteError('truncated_source', true, 'The file shrank during the write.');
    }
    const chunk = buffer.subarray(0, bytesRead);
    hash.update(chunk);
    await destination.write(chunk, 0, chunk.length);
    offset += bytesRead;
    written += bytesRead;
  }
  return written;
}

async function verifyTags(tempPath: string, values: TagValues): Promise<void> {
  let parsed: Awaited<ReturnType<typeof parseFile>>;
  try {
    parsed = await parseFile(tempPath, { duration: false, skipCovers: true });
  } catch {
    throw new TagWriteError('verify_failed', false, 'The rewritten file could not be parsed.');
  }
  const common = parsed.common;
  const mismatches: string[] = [];
  if ((common.title ?? '') !== values.title) mismatches.push('title');
  if ((common.album ?? '') !== values.album) mismatches.push('album');
  if ((common.albumartist ?? '') !== values.albumArtist) mismatches.push('albumArtist');
  if ((common.artist ?? '') !== (values.artists[0] ?? '')) mismatches.push('artist');
  if (values.year !== null && (common.year ?? null) !== values.year) mismatches.push('year');
  if (values.trackNo > 0 && (common.track?.no ?? null) !== values.trackNo) mismatches.push('trackNo');
  if (values.discNo > 0 && (common.disk?.no ?? null) !== values.discNo) mismatches.push('discNo');
  if (values.genre) {
    const genres = (common.genre ?? []).map((value) => value.toLowerCase());
    if (!genres.includes(values.genre.toLowerCase())) mismatches.push('genre');
  }
  if (mismatches.length > 0) {
    throw new TagWriteError(
      'verify_failed',
      false,
      `The rewritten tags did not read back correctly (${mismatches.join(', ')}).`,
    );
  }
}

export interface WriteTagsOptions {
  path: string;
  values: TagValues;
  /** Runs after the temp file is written and verified, before `rename()`. */
  beforeCommit?: (info: { sha256: string }) => Promise<void>;
}

export async function writeTagsAtomic(options: WriteTagsOptions): Promise<TagWriteResult> {
  // Refuse a symlinked source before opening anything. `stat`/`open` follow a final-component
  // symlink, so the old code read and copied the *target* into a new file and then `rename()`d
  // that copy over the link: the link vanished, the audio was duplicated on disk, and whatever
  // the link pointed at was left untouched. `docs/SECURITY.md` makes symlinks unsupported
  // anywhere under `data/library` (`packages/fs/src/paths.ts` opens with `O_NOFOLLOW`).
  const linkInfo = await lstat(options.path).catch((error: unknown) => {
    throw classifyFileError(error);
  });
  if (linkInfo.isSymbolicLink()) throw symlinkRefused();

  const directory = dirname(options.path);
  const tempPath = tempPathFor(options.path, tempSuffix());

  const hash = createHash('sha256');
  let sizeBytes = 0;
  let format: PlanFormat = 'mp3';
  let source: FileHandle | null = null;
  let destination: FileHandle | null = null;
  let committed = false;

  try {
    // `O_NOFOLLOW` closes the race between the `lstat` above and this open: it fails with `ELOOP`
    // instead of silently following a link planted in between.
    source = await open(options.path, constants.O_RDONLY | constants.O_NOFOLLOW);
    const info = await source.stat();
    if (!info.isFile()) {
      throw new TagWriteError('file_missing', false, 'The path is not a regular file.');
    }
    const plan = await planFor(await makeReader(source, info.size), options.values);
    format = plan.format;

    destination = await open(tempPath, 'wx', 0o600);
    for (const part of plan.parts) {
      if (part.kind === 'bytes') {
        hash.update(part.data);
        await destination.write(part.data, 0, part.data.length);
        sizeBytes += part.data.length;
      } else {
        sizeBytes += await copyRange(source, destination, part.start, part.end, hash);
      }
    }
    await destination.sync();
    await destination.close();
    destination = null;

    // Preserve the permission bits, and ownership where the process may hand the file to another
    // owner (a rootless container cannot, and that is not an error). `0o7777` also carried
    // setuid/setgid/sticky onto a file we just rewrote, which no tag edit has any business doing.
    await chmod(tempPath, info.mode & 0o777);
    try {
      await chown(tempPath, info.uid, info.gid);
    } catch (error) {
      const code = (error as NodeJS.ErrnoException).code;
      if (code !== 'EPERM' && code !== 'ENOSYS' && code !== 'ENOTSUP') throw error;
    }

    await verifyTags(tempPath, options.values);
    await options.beforeCommit?.({ sha256: hash.copy().digest('hex') });
    await rename(tempPath, options.path);
    committed = true;
  } finally {
    await destination?.close().catch(() => undefined);
    await source?.close().catch(() => undefined);
    if (!committed) await unlink(tempPath).catch(() => undefined);
  }

  // Directory fsync makes the rename durable. Some network filesystems refuse
  // it; that is not a failure of the write itself.
  const dirHandle = await open(directory, 'r').catch(() => null);
  if (dirHandle) {
    await dirHandle.sync().catch(() => undefined);
    await dirHandle.close().catch(() => undefined);
  }

  return { sha256: hash.digest('hex'), sizeBytes, format };
}

