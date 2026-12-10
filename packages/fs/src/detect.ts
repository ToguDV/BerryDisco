import { extname } from 'node:path';

export type DetectedContainer = 'flac' | 'mp3' | 'mp4' | 'ogg' | 'wav' | 'aiff' | 'wma' | 'ape' | 'dsf' | 'unknown';
export type DetectedCodec = 'flac' | 'mp3' | 'aac' | 'alac' | 'vorbis' | 'opus' | 'pcm' | 'aiff' | 'wma' | 'ape' | 'dsd' | 'unknown';

export interface DetectedAudio {
  container: DetectedContainer;
  codec: DetectedCodec;
  mime: string;
  extension: string;
  lossless: boolean;
}

export class UnsupportedCodecError extends Error {
  constructor(
    readonly detected: string,
    readonly extension: string,
    message?: string,
  ) {
    super(message ?? `unsupported codec: ${detected}`);
    this.name = 'UnsupportedCodecError';
  }
}

const EXTENSIONS: Record<string, DetectedAudio> = {
  flac: { container: 'flac', codec: 'flac', mime: 'audio/flac', extension: 'flac', lossless: true },
  mp3: { container: 'mp3', codec: 'mp3', mime: 'audio/mpeg', extension: 'mp3', lossless: false },
  m4a: { container: 'mp4', codec: 'aac', mime: 'audio/mp4', extension: 'm4a', lossless: false },
  aac: { container: 'unknown', codec: 'aac', mime: 'audio/aac', extension: 'aac', lossless: false },
  ogg: { container: 'ogg', codec: 'vorbis', mime: 'audio/ogg', extension: 'ogg', lossless: false },
  opus: { container: 'ogg', codec: 'opus', mime: 'audio/ogg', extension: 'opus', lossless: false },
  wav: { container: 'wav', codec: 'pcm', mime: 'audio/wav', extension: 'wav', lossless: true },
  aiff: { container: 'aiff', codec: 'aiff', mime: 'audio/aiff', extension: 'aiff', lossless: true },
};

/**
 * Codec families served only through the transcode cache (ADR-0021). They are not in
 * `EXTENSIONS` because the decision to accept them is a server setting, not a property of the
 * container: the same bytes are rejected on a v1 server and accepted on one with
 * `TRANSCODE_ENABLED=true`.
 */
const TRANSCODE_EXTENSIONS: Record<string, DetectedAudio> = {
  wma: { container: 'wma', codec: 'wma', mime: 'audio/x-ms-wma', extension: 'wma', lossless: false },
  ape: { container: 'ape', codec: 'ape', mime: 'audio/x-ape', extension: 'ape', lossless: true },
  dsf: { container: 'dsf', codec: 'dsd', mime: 'audio/x-dsf', extension: 'dsf', lossless: true },
};

/** Content signatures that announce a codec the extension allow-list may not name (SECURITY §6.4). */
const TRANSCODE_MAGIC: Record<string, (header: Buffer) => boolean> = {
  // ASF header GUID 30 26 B2 75 8E 66 CF 11
  wma: (header) =>
    header.length >= 4 &&
    header[0] === 0x30 &&
    header[1] === 0x26 &&
    header[2] === 0xb2 &&
    header[3] === 0x75,
  ape: (header) => header.subarray(0, 4).toString('latin1') === 'MAC ',
  dsf: (header) => header.subarray(0, 4).toString('latin1') === 'DSD ',
};

export interface DetectOptions {
  /**
   * Accept WMA, APE and DSD, i.e. a server whose transcode cache is enabled. Default `false`,
   * which keeps AC-21 intact: those files are rejected before any bytes are indexed.
   */
  allowTranscodeCodecs?: boolean;
}

export function extensionOf(filename: string): string {
  return extname(filename).slice(1).toLowerCase();
}

export function isAllowedExtension(filename: string, allowed: readonly string[]): boolean {
  return allowed.includes(extensionOf(filename));
}

export function isLossless(container: DetectedContainer, codec: DetectedCodec): boolean {
  if (codec === 'flac' || codec === 'alac' || codec === 'pcm' || codec === 'aiff') return true;
  return container === 'flac' || container === 'wav' || container === 'aiff';
}

export function mimeForContainer(container: string): string {
  switch (container) {
    case 'flac':
      return 'audio/flac';
    case 'mp3':
      return 'audio/mpeg';
    case 'mp4':
      return 'audio/mp4';
    case 'ogg':
      return 'audio/ogg';
    case 'wav':
      return 'audio/wav';
    case 'aiff':
      return 'audio/aiff';
    case 'wma':
      return 'audio/x-ms-wma';
    case 'ape':
      return 'audio/x-ape';
    case 'dsf':
      return 'audio/x-dsf';
    default:
      return 'application/octet-stream';
  }
}

/**
 * ffmpeg input demuxer for the analysis decode, from our own detection (SECURITY §6.5), so a
 * crafted container can never make ffmpeg choose another demuxer. The container is what the
 * demuxer probes; `.aac` has no container we detect (`unknown`), so its codec names it.
 * `null` means "detection writes no such pair" — the caller refuses to spawn rather than let
 * ffmpeg sniff.
 */
export function analysisInputFormat(container: string, codec: string): string | null {
  switch (container) {
    case 'flac':
      return 'flac';
    case 'mp3':
      return 'mp3';
    case 'mp4':
      return 'mov';
    case 'ogg':
      return 'ogg';
    case 'wav':
      return 'wav';
    case 'aiff':
      return 'aiff';
    case 'wma':
      return 'asf';
    case 'ape':
      return 'ape';
    case 'dsf':
      return 'dsf';
    default:
      return container === 'unknown' && codec === 'aac' ? 'aac' : null;
  }
}

/**
 * SECURITY §6.4: content first, extension second, both must agree. The header
 * check catches a renamed archive or a container the extension lies about;
 * music-metadata later verifies the codec itself.
 */
export function detectAudio(
  filename: string,
  header: Buffer,
  options: DetectOptions = {},
): DetectedAudio {
  const ext = extensionOf(filename);

  for (const [canonicalExtension, audio] of Object.entries(TRANSCODE_EXTENSIONS)) {
    const byExtension = ext === canonicalExtension;
    const byMagic = TRANSCODE_MAGIC[canonicalExtension]!(header);
    if (!byExtension && !byMagic) continue;
    if (!options.allowTranscodeCodecs) {
      throw new UnsupportedCodecError(
        audio.codec,
        ext,
        `${audio.codec.toUpperCase()} is not supported by this server; the transcode cache is disabled (TRANSCODE_ENABLED).`,
      );
    }
    // SECURITY §6.4: content first, extension second, both must agree. A `.flac` that is really
    // an ASF container is a renamed file, not a track to index.
    if (!byExtension) {
      throw new UnsupportedCodecError(
        audio.codec,
        ext,
        `file content is ${audio.codec.toUpperCase()} but the extension is .${ext || 'none'}`,
      );
    }
    if (!byMagic) {
      throw new UnsupportedCodecError(
        audio.codec,
        ext,
        `file content does not match the .${ext} container`,
      );
    }
    return { ...audio };
  }

  const base = EXTENSIONS[ext];
  if (!base) {
    throw new UnsupportedCodecError(ext || 'unknown', ext, `unsupported file extension: ${ext || 'none'}`);
  }

  const ascii = (start: number, end: number) => header.subarray(start, end).toString('latin1');
  const matches = (): boolean => {
    switch (base.container) {
      case 'flac':
        return ascii(0, 4) === 'fLaC';
      case 'mp3':
        return ascii(0, 3) === 'ID3' || (header[0] === 0xff && (header[1]! & 0xe0) === 0xe0);
      case 'mp4':
        return ascii(4, 8) === 'ftyp';
      case 'ogg':
        return ascii(0, 4) === 'OggS';
      case 'wav':
        return ascii(0, 4) === 'RIFF' && ascii(8, 12) === 'WAVE';
      case 'aiff':
        return ascii(0, 4) === 'FORM' && (ascii(8, 12) === 'AIFF' || ascii(8, 12) === 'AIFC');
      case 'unknown':
        return true;
      default:
        return false;
    }
  };

  if (!matches()) {
    throw new UnsupportedCodecError(ext, ext, `file content does not match the .${ext} container`);
  }

  if (base.container === 'ogg') {
    const probe = header.subarray(0, 256).toString('latin1');
    if (probe.includes('OpusHead')) {
      return { ...base, codec: 'opus', mime: 'audio/ogg' };
    }
    if (probe.includes('vorbis')) {
      return { ...base, codec: 'vorbis', mime: 'audio/ogg' };
    }
  }

  return base;
}

/** Refines the codec after music-metadata has read the stream. */
export function normalizeCodec(
  metadataCodec: string | undefined,
  container: DetectedContainer,
  fallback: DetectedCodec,
): DetectedCodec {
  const value = (metadataCodec ?? '').toLowerCase();
  if (value.includes('alac')) return 'alac';
  if (value.includes('flac')) return 'flac';
  if (value.includes('mp3') || value.includes('mpeg')) return 'mp3';
  if (value.includes('aac')) return 'aac';
  if (value.includes('vorbis')) return 'vorbis';
  if (value.includes('opus')) return 'opus';
  if (value.includes('pcm') || value.includes('wave')) return 'pcm';
  if (value.includes('aiff')) return 'aiff';
  if (value.includes('wma')) return 'wma';
  if (value.includes('ape')) return 'ape';
  if (value.includes('dsd')) return 'dsd';
  if (container === 'flac') return 'flac';
  return fallback;
}
