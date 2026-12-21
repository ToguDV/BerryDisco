import { basename, extname } from 'node:path';
import { mkdir, writeFile } from 'node:fs/promises';
import { parseFile } from 'music-metadata';
import sharp from 'sharp';
import {
  detectAudio,
  isLossless,
  normalizeCodec,
  sha256Buffer,
  type DetectedAudio,
} from '@berrydisco/fs';
import type { ImportWarning } from '@berrydisco/contracts';

export interface AlbumHint {
  album?: string;
  albumArtist?: string;
  year?: number;
}

export interface ParsedTrack {
  title: string;
  artist: string;
  albumArtist: string;
  album: string;
  year: number | null;
  trackNo: number;
  discNo: number;
  genre: string | null;
  durationMs: number;
  codec: string;
  container: string;
  bitrateKbps: number;
  bitrateMode: 'lossless' | 'lossy';
  sampleRateHz: number;
  channels: number;
  metadataConfidence: 'low' | 'medium' | 'high';
  coverSha256: string | null;
  detected: DetectedAudio;
  warnings: ImportWarning[];
  titleFromFilename: boolean;
}

const PARSE_TIMEOUT_MS = 30_000;

function filenameFacts(filename: string): { title: string; artist: string | null } {
  const stem = basename(filename, extname(filename)).replace(/_/g, ' ').trim();
  const withoutNumber = stem
    .replace(/^\s*\d{1,3}\s*[-._)]\s*/, '')
    .replace(/^\s*\d{1,3}\s+/, '')
    .trim();
  const artistSplit = /^(.+?)\s+-\s+(.+)$/.exec(withoutNumber);
  if (artistSplit) {
    return { artist: artistSplit[1]!.trim(), title: artistSplit[2]!.trim() };
  }
  return { title: withoutNumber || stem || 'Untitled', artist: null };
}

function cleanText(value: string | undefined | null): string | null {
  if (!value) return null;
  // eslint-disable-next-line no-control-regex
  const trimmed = value.replace(/[\u0000-\u001f\u007f]/g, ' ').replace(/\s+/g, ' ').trim();
  return trimmed || null;
}

async function parseWithTimeout(
  path: string,
  options: { skipCovers?: boolean } = {},
): Promise<Awaited<ReturnType<typeof parseFile>>> {
  let timer: NodeJS.Timeout | undefined;
  try {
    return await Promise.race([
      parseFile(path, { duration: true, skipCovers: options.skipCovers ?? false }),
      new Promise<never>((_resolve, reject) => {
        timer = setTimeout(
          () => reject(new Error('parse_timeout')),
          PARSE_TIMEOUT_MS,
        );
      }),
    ]);
  } finally {
    if (timer) clearTimeout(timer);
  }
}

/**
 * Compressed-artwork cap (SECURITY §6.5): a tag block may not carry more than 16 MiB of image.
 * Unchanged in behaviour, now shared with the warning text.
 */
export const MAX_COVER_BYTES = 16 * 1024 * 1024;

/**
 * Decoded-bitmap cap (SECURITY §6.5, SEC-23): 16 000 000 pixels, i.e. 4000 x 4000.
 *
 * The byte cap above is not enough on its own. A 143 KB PNG can legally declare 7000 x 7000 and
 * inflate to 147 MB of RGB — `test/fixtures/bomb-cover.flac`, the SEC-23 fixture, measures a
 * 188 MB RSS peak through this very pipeline. sharp's default `limitInputPixels` is 268 402 689
 * (16383 x 16383), which stops a 400 MP monster but still allows ~800 MB of RGB, so the cap is set
 * here rather than inherited.
 *
 * 16 MP is chosen so that the per-job memory figure `MAX_PARALLEL_IMPORTS` in `batch.ts` is argued
 * from (~60 MB of decoded artwork) becomes an enforced ceiling instead of an assumption: 16 MP x 4
 * bytes (RGBA) = 64 MB, and 4 concurrent imports fit the 1 GB worker limit. It is 3.3x the 1200 px
 * the artwork is resized to, so the output is identical for every cover under it; above it the
 * artwork is dropped, never resized, and the import still succeeds with a `cover_skipped` warning
 * (a 6000 x 6000 scan, 36 MP, is over the cap and therefore loses its cover).
 */
export const MAX_COVER_PIXELS = 16_000_000;

/** The dimensions sharp reports from a header, without decoding any pixels. */
export interface CoverGeometry {
  width?: number | undefined;
  height?: number | undefined;
  pageHeight?: number | undefined;
  pages?: number | undefined;
}

/**
 * Pixels a decoder has to hold for this cover. Multi-page files count every page: sharp decodes the
 * first page by default, but a 100-page GIF at 1000 x 1000 is exactly the shape the cap exists for.
 */
export function coverPixels(geometry: CoverGeometry): number {
  const width = geometry.width ?? 0;
  const frameHeight = geometry.pageHeight ?? geometry.height ?? 0;
  const pages = geometry.pages && geometry.pages > 0 ? geometry.pages : 1;
  const pixels = width * frameHeight * pages;
  return Number.isFinite(pixels) && pixels > 0 ? pixels : 0;
}

export type CoverRejection = 'too_many_bytes' | 'too_many_pixels' | 'too_large_output';

/** Which cap this artwork breaks, or `null` when it is safe to decode. Pure, so it is unit-tested. */
export function coverRejection(bytes: number, geometry: CoverGeometry): CoverRejection | null {
  if (bytes > MAX_COVER_BYTES) return 'too_many_bytes';
  if (coverPixels(geometry) > MAX_COVER_PIXELS) return 'too_many_pixels';
  return null;
}

/** The result of decoding one cover: a stored digest, or why the artwork was not stored. */
export type CoverOutcome =
  | { stored: true; sha256: string }
  | { stored: false; rejection: CoverRejection };

/**
 * Decode-and-store one cover, enforcing both caps first. Exported for the cap boundary case in
 * `apps/worker/test/metadata-cover.test.ts`, which has to call it with an image that sits exactly on
 * `MAX_COVER_PIXELS`: sharp's own limit is exclusive (`pixels > limitInputPixels` throws), and a
 * future sharp that made it inclusive would silently turn every at-cap cover into `cover_failed`.
 */
export async function processCover(data: Uint8Array, derivedRoot: string): Promise<CoverOutcome> {
  const buffer = Buffer.from(data);
  if (buffer.length > MAX_COVER_BYTES) return { stored: false, rejection: 'too_many_bytes' };
  // `metadata()` parses the IHDR / SOF and stops; no bitmap is allocated, which is what lets the
  // pixel cap be enforced *before* the decode instead of by watching RSS afterwards.
  const geometry = await sharp(buffer, { limitInputPixels: false }).metadata();
  const rejection = coverRejection(buffer.length, geometry);
  if (rejection) return { stored: false, rejection };
  let output: Buffer | null = null;
  for (const quality of [85, 75, 65]) {
    output = await sharp(buffer, { limitInputPixels: MAX_COVER_PIXELS })
      .rotate()
      .resize(1200, 1200, { fit: 'inside', withoutEnlargement: true })
      .jpeg({ quality, mozjpeg: true })
      .toBuffer();
    if (output.length <= 400 * 1024) break;
  }
  if (!output || output.length > 400 * 1024) {
    return { stored: false, rejection: 'too_large_output' };
  }
  const sha = sha256Buffer(output);
  const dir = `${derivedRoot}/cover/${sha.slice(0, 2)}`;
  await mkdir(dir, { recursive: true });
  await writeFile(`${dir}/${sha}.jpg`, output, { flag: 'w' });
  return { stored: true, sha256: sha };
}

/** The `cover_skipped` copy for a rejected cover. The cap is named so an operator can act on it. */
export function coverSkipMessage(rejection: CoverRejection): string {
  switch (rejection) {
    case 'too_many_pixels':
      return `Embedded artwork is larger than the ${MAX_COVER_PIXELS / 1_000_000} megapixel cover cap; the track has no cover.`;
    case 'too_many_bytes':
      return `Embedded artwork is larger than the ${MAX_COVER_BYTES / (1024 * 1024)} MiB cover cap; the track has no cover.`;
    default:
      return 'Embedded artwork was too large or could not be converted; the track has no cover.';
  }
}

export interface ParseOptions {
  /**
   * Accept the transcode-only families (ALAC, APE, WMA, DSD). `false` keeps AC-21: the import
   * fails with `unsupported_codec` because there is no way to play the file (ADR-0021).
   */
  allowTranscodeCodecs?: boolean;
  /** Longest accepted audio duration in seconds (`limits.maxTrackDurationSec`). */
  maxDurationSec?: number;
}

/** Defaults match `packages/config` and SECURITY §6.5's fixed media limits. */
export const DEFAULT_MAX_DURATION_SEC = 4 * 60 * 60;
export const MAX_SAMPLE_RATE_HZ = 768_000;
export const MAX_CHANNELS = 8;

/**
 * Duration, sample rate and channel limits on parsed metadata (SECURITY §6.5). Shared by the
 * pre-decode preflight and `parseTrack`, so an over-limit upload fails as `track_too_long`,
 * `sample_rate_too_high` or `channels_unsupported` before ffmpeg spends a full decode on it.
 */
export function assertFormatLimits(
  format: {
    duration?: number | null;
    sampleRate?: number | null;
    numberOfChannels?: number | null;
  },
  maxDurationSec: number = DEFAULT_MAX_DURATION_SEC,
): void {
  const durationSec = format.duration ?? 0;
  if (durationSec > maxDurationSec) throw new Error('track_too_long');
  if ((format.sampleRate ?? 0) > MAX_SAMPLE_RATE_HZ) throw new Error('sample_rate_too_high');
  if ((format.numberOfChannels ?? 0) > MAX_CHANNELS) throw new Error('channels_unsupported');
}

/**
 * Reads metadata before decode validation so an over-limit file is rejected by its parsed
 * format limits instead of a full ffmpeg pass (which could also time out and be retried as
 * infrastructure). Unparseable metadata is not judged here: decode validation classifies a
 * corrupt file as damage/repair, preserving `file_damaged` for corrupt inputs. A metadata parse
 * timeout keeps the existing retryable `parse_timeout` classification.
 */
export async function preflightTrackLimits(
  path: string,
  maxDurationSec: number = DEFAULT_MAX_DURATION_SEC,
): Promise<void> {
  let metadata: Awaited<ReturnType<typeof parseFile>>;
  try {
    metadata = await parseWithTimeout(path, { skipCovers: true });
  } catch (error) {
    if (error instanceof Error && error.message === 'parse_timeout') throw error;
    return;
  }
  assertFormatLimits(metadata.format, maxDurationSec);
}

export async function parseTrack(
  path: string,
  filename: string,
  header: Buffer,
  derivedRoot: string,
  hint: AlbumHint = {},
  options: ParseOptions = {},
): Promise<ParsedTrack> {
  const detected = detectAudio(filename, header, {
    allowTranscodeCodecs: options.allowTranscodeCodecs === true,
  });
  const metadata = await parseWithTimeout(path);
  const common = metadata.common;
  const format = metadata.format;

  const codec = normalizeCodec(format.codec, detected.container, detected.codec);
  const transcodeOnly = new Set(['alac', 'ape', 'wma', 'dsd']);
  if (transcodeOnly.has(codec)) {
    if (!options.allowTranscodeCodecs) throw new Error(`unsupported_codec:${codec}`);
  } else {
    const decodable = new Set(['flac', 'mp3', 'aac', 'vorbis', 'opus', 'pcm', 'aiff']);
    if (!decodable.has(codec)) throw new Error(`unsupported_codec:${codec}`);
  }

  const durationSec = format.duration ?? 0;
  assertFormatLimits(format, options.maxDurationSec ?? DEFAULT_MAX_DURATION_SEC);

  const facts = filenameFacts(filename);
  const titleTag = cleanText(common.title);
  const artistTag = cleanText(common.artist);
  const albumArtistTag = cleanText(common.albumartist);
  const albumTag = cleanText(common.album);

  const titleFromFilename = !titleTag;
  const title = titleTag ?? facts.title;
  const artist = artistTag ?? facts.artist ?? hint.albumArtist ?? 'Unknown Artist';
  const albumArtist = albumArtistTag ?? hint.albumArtist ?? artist;
  const album = albumTag ?? hint.album ?? 'Unknown Album';
  const year = common.year ?? hint.year ?? null;
  const trackNo = common.track?.no ?? 0;
  const discNo = common.disk?.no ?? 1;
  const genre = cleanText(common.genre?.[0]) ?? null;

  const warnings: ImportWarning[] = [];
  if (titleFromFilename) {
    warnings.push({
      code: 'title_from_filename',
      message: 'The title was derived from the filename; the file has no title tag.',
    });
  }
  if (!albumTag) {
    warnings.push({
      code: 'missing_album',
      message: 'The album tag is missing; the track was filed under Unknown Album or an upload hint.',
    });
  }
  if (!artistTag) {
    warnings.push({
      code: 'missing_artist',
      message: 'The artist tag is missing; the track was attributed from the filename or album hint.',
    });
  }
  if (year === null) {
    warnings.push({ code: 'missing_year', message: 'The release year is unknown.' });
  }

  const present = [titleTag, artistTag, albumTag].filter(Boolean).length;
  let metadataConfidence: ParsedTrack['metadataConfidence'];
  if (titleFromFilename || present === 0) metadataConfidence = 'low';
  else if (present === 3) metadataConfidence = 'high';
  else metadataConfidence = 'medium';
  if (metadataConfidence === 'low') {
    warnings.push({
      code: 'metadata_low',
      message: 'Metadata confidence is low; this track appears in Needs review.',
    });
  }

  let coverSha256: string | null = null;
  const picture = common.picture?.[0];
  if (picture?.data) {
    try {
      if (picture.format?.toLowerCase().includes('svg')) {
        throw new Error('svg_cover');
      }
      const cover = await processCover(picture.data, derivedRoot);
      if (cover.stored) {
        coverSha256 = cover.sha256;
      } else {
        warnings.push({ code: 'cover_skipped', message: coverSkipMessage(cover.rejection) });
      }
    } catch {
      warnings.push({
        code: 'cover_failed',
        message: 'Embedded artwork could not be read; the track has no cover.',
      });
    }
  }

  const lossless = isLossless(detected.container, codec);
  return {
    title,
    artist,
    albumArtist,
    album,
    year,
    trackNo,
    discNo,
    genre,
    durationMs: Math.max(0, Math.round(durationSec * 1000)),
    codec,
    container: detected.container,
    bitrateKbps: Math.max(0, Math.round((format.bitrate ?? 0) / 1000)),
    bitrateMode: lossless ? 'lossless' : 'lossy',
    sampleRateHz: format.sampleRate ?? 0,
    channels: format.numberOfChannels ?? 0,
    metadataConfidence,
    coverSha256,
    detected,
    warnings,
    titleFromFilename,
  };
}
