/**
 * Codec families the shipping clients cannot decode, and the one derivative profile that makes
 * them playable. The profile table and the path builder are pure data, so the API (does a
 * derivative exist for this track?) and the worker (what do I run ffmpeg with?) read one table;
 * the two helpers at the end are the only filesystem calls and they answer "is it ready?" and
 * "mark it used" for both.
 *
 * Path shape is fixed by architecture §5.2 and ADR-0021:
 * `derived/transcode/{sha256}/{profile}.{ext}`. The sha256 is the track's *original* digest, so a
 * derivative survives a tag edit only when the bytes are unchanged (ADR-0015 moves the old digest
 * to `track_content_hashes`), which is exactly when the derivative is still the same audio.
 */
import { stat, utimes } from 'node:fs/promises';

export const TRANSCODE_CODECS = ['alac', 'ape', 'wma', 'dsd'] as const;

export type TranscodeCodec = (typeof TRANSCODE_CODECS)[number];

export interface DerivativeProfile {
  /** Stable profile name; part of the cache path and of `X-Berry-Transcode-Profile`. */
  name: string;
  /** Container extension of the produced file, without the dot. */
  extension: string;
  mime: string;
  /** ffmpeg muxer (`-f`), which the temporary file's extension cannot imply. */
  muxer: string;
  /** ffmpeg arguments between `-i <source>` and the output path. */
  codecArgs: readonly string[];
}

/**
 * AAC-LC at 160 kbit/s in MP4. The desktop renderer decodes it through Chromium's bundled
 * ffmpeg, it is seekable without an index rewrite, and it is ~1/8 of DSD64's bitrate. A lossless profile
 * (`flac-16`) is a second entry in this table when a use case appears; shipping it now would be a
 * profile nothing selects.
 */
export const DERIVATIVE_PROFILES = {
  'aac-160': {
    name: 'aac-160',
    extension: 'm4a',
    mime: 'audio/mp4',
    muxer: 'mp4',
    codecArgs: ['-c:a', 'aac', '-b:a', '160k', '-movflags', '+faststart'],
  },
} as const satisfies Record<string, DerivativeProfile>;

export type DerivativeProfileName = keyof typeof DERIVATIVE_PROFILES;

export function isTranscodeCodec(codec: string): codec is TranscodeCodec {
  return (TRANSCODE_CODECS as readonly string[]).includes(codec);
}

/**
 * Input demuxer for ffmpeg, from our own detection (SECURITY §6.5): the container can never ask
 * ffmpeg to sniff another format. Unknown codecs fall back to `null`, which the caller treats as
 * "not transcodable" before spawning anything.
 */
export function transcodeInputFormat(codec: string): string | null {
  switch (codec) {
    case 'alac':
      return 'mov';
    case 'wma':
      return 'asf';
    case 'ape':
      return 'ape';
    case 'dsd':
      return 'dsf';
    default:
      return null;
  }
}

/** The profile that makes this codec playable, or `null` when the original already plays. */
export function derivativeProfileFor(codec: string): DerivativeProfile | null {
  return isTranscodeCodec(codec) ? DERIVATIVE_PROFILES['aac-160'] : null;
}

export function derivativeProfileByName(name: string): DerivativeProfile | null {
  // `hasOwn`, not `in`: indexing the table with `__proto__`/`constructor`/`toString` would
  // otherwise resolve an inherited property and hand the caller an object that is not a profile.
  if (!Object.hasOwn(DERIVATIVE_PROFILES, name)) return null;
  return (DERIVATIVE_PROFILES as Record<string, DerivativeProfile>)[name] ?? null;
}

/**
 * Cache-relative path (forward slashes, relative to `data/derived`). The caller joins it onto the
 * derived root; the sha256 shape is validated so a stored digest can never escape the cache.
 */
export function derivativeRelativePath(sha256: string, profile: DerivativeProfile): string {
  if (!/^[0-9a-f]{64}$/.test(sha256)) {
    throw new Error('derivative path requires a lowercase hex sha256');
  }
  return `transcode/${sha256}/${profile.name}.${profile.extension}`;
}

/**
 * Size of a usable derivative, or `null` when the file is missing or empty. Shared by the API
 * (does this play get a derivative?) and the worker (is this job a cache hit?) so the two cannot
 * disagree about what "ready" means.
 */
export async function derivativeSize(path: string): Promise<number | null> {
  const info = await stat(path).catch(() => null);
  if (!info?.isFile() || info.size === 0) return null;
  return info.size;
}

/** Touch on every served read, which is what makes eviction LRU rather than FIFO. */
export async function touchDerivative(path: string): Promise<void> {
  const now = new Date();
  await utimes(path, now, now).catch(() => undefined);
}
