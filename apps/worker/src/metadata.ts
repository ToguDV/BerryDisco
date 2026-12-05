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

async function parseWithTimeout(path: string): Promise<Awaited<ReturnType<typeof parseFile>>> {
  let timer: NodeJS.Timeout | undefined;
  try {
    return await Promise.race([
      parseFile(path, { duration: true, skipCovers: false }),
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

async function processCover(
  data: Uint8Array,
  derivedRoot: string,
): Promise<string | null> {
  if (data.length > 16 * 1024 * 1024) return null;
  let output: Buffer | null = null;
  for (const quality of [85, 75, 65]) {
    output = await sharp(Buffer.from(data))
      .rotate()
      .resize(1200, 1200, { fit: 'inside', withoutEnlargement: true })
      .jpeg({ quality, mozjpeg: true })
      .toBuffer();
    if (output.length <= 400 * 1024) break;
  }
  if (!output || output.length > 400 * 1024) return null;
  const sha = sha256Buffer(output);
  const dir = `${derivedRoot}/cover/${sha.slice(0, 2)}`;
  await mkdir(dir, { recursive: true });
  await writeFile(`${dir}/${sha}.jpg`, output, { flag: 'w' });
  return sha;
}

export async function parseTrack(
  path: string,
  filename: string,
  header: Buffer,
  derivedRoot: string,
  hint: AlbumHint = {},
): Promise<ParsedTrack> {
  const detected = detectAudio(filename, header);
  const metadata = await parseWithTimeout(path);
  const common = metadata.common;
  const format = metadata.format;

  const codec = normalizeCodec(format.codec, detected.container, detected.codec);
  if (codec === 'alac' || codec === 'wma' || codec === 'ape' || codec === 'dsd') {
    throw new Error(`unsupported_codec:${codec}`);
  }
  const decodable = new Set(['flac', 'mp3', 'aac', 'vorbis', 'opus', 'pcm', 'aiff']);
  if (!decodable.has(codec)) {
    throw new Error(`unsupported_codec:${codec}`);
  }

  const durationSec = format.duration ?? 0;
  if (durationSec > 4 * 60 * 60) throw new Error('track_too_long');
  if ((format.sampleRate ?? 0) > 768_000) throw new Error('sample_rate_too_high');
  if ((format.numberOfChannels ?? 0) > 8) throw new Error('channels_unsupported');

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
      coverSha256 = await processCover(picture.data, derivedRoot);
      if (!coverSha256) {
        warnings.push({
          code: 'cover_skipped',
          message: 'Embedded artwork was too large or could not be converted; the track has no cover.',
        });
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
