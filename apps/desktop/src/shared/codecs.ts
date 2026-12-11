/**
 * What the desktop offers is the server's answer, not a list in this file.
 *
 * `GET /server/info` → `limits.allowedCodecs` is the one source of truth
 * ([`docs/api/API.md`](../../../../docs/api/API.md) §7.3), derived on the server from
 * `ALLOWED_CODECS` ([`packages/config`](../../../../packages/config/src/index.ts)). This module
 * does one thing: translate those ids into the file extensions a native dialog can filter on, so
 * the filter cannot drift from the server by an extension.
 *
 * The translation is a *pre-filter only*. The server decides by magic bytes
 * ([`packages/fs/src/detect.ts`](../../../../packages/fs/src/detect.ts)) and an ALAC file renamed
 * to `.mp3` is still rejected at import with `unsupported_codec`
 * ([ADR-0005](../../../../docs/adr/0005-audio-storage-and-streaming.md)). A client that read
 * container headers to "be sure" would be a second decoder, which is why it does not.
 */

/**
 * The reference set, used until `/server/info` answers (offline start, or a server that failed
 * the discovery call). It mirrors the `ALLOWED_CODECS` default, and it is a fallback, never a
 * second policy: an upload still goes through the server's check.
 */
export const DEFAULT_ALLOWED_CODECS: readonly string[] = [
  'flac',
  'mp3',
  'm4a',
  'aac',
  'ogg',
  'opus',
  'wav',
  'aiff',
];

/**
 * Codec id → file extensions. The only table of its kind in this client.
 *
 * `vorbis`/`pcm`/`mp4` are aliases a deployment can put in `ALLOWED_CODECS`; they resolve to the
 * extension the same file actually carries. The transcode codecs (`alac`, `wma`, `ape`, ADR-0021)
 * are offered only when the server advertises them in `allowedCodecs` — which it does only with
 * the cache enabled — so the reference set below still excludes them. DSD is keyed twice: the
 * server advertises the *container* id `dsf` (`TRANSCODE_EXTENSIONS` in `packages/config`), while
 * `dsd` is the codec id in `packages/contracts` `CODECS`; both map to the same extensions.
 */
const CODEC_EXTENSIONS: Readonly<Record<string, readonly string[]>> = {
  flac: ['flac'],
  mp3: ['mp3'],
  m4a: ['m4a'],
  mp4: ['m4a'],
  aac: ['aac'],
  ogg: ['ogg'],
  vorbis: ['ogg'],
  opus: ['opus'],
  wav: ['wav'],
  pcm: ['wav'],
  aiff: ['aiff'],
  alac: ['alac', 'm4a'],
  wma: ['wma'],
  ape: ['ape'],
  dsf: ['dsf', 'dff'],
  dsd: ['dsf', 'dff'],
};

/** Every extension a music folder can contain that is *audio*, supported or not. */
const AUDIO_EXTENSIONS: ReadonlySet<string> = new Set([
  ...Object.values(CODEC_EXTENSIONS).flat(),
  // Audio the server refuses, but the user meant to add: counted as skipped, not ignored.
  'wma',
  'ape',
  'dsf',
  'dff',
  'wv',
  'alac',
  'm4p',
  'm4b',
  'aif',
  'aifc',
  'caf',
  'mka',
  'webm',
  'mp2',
  'ac3',
  'dts',
  'au',
  'snd',
  'ra',
  'rm',
  'oga',
  'spx',
]);

/** The extension of a filename, lower-cased, without the dot; empty when there is none. */
export function extensionOfFile(filename: string): string {
  const base = filename.slice(Math.max(filename.lastIndexOf('/'), filename.lastIndexOf('\\')) + 1);
  const dot = base.lastIndexOf('.');
  // A leading dot is a hidden file's name, not an extension (`.flac` has no extension), and a
  // trailing dot is a name that happens to end in one.
  if (dot <= 0 || dot === base.length - 1) return '';
  return base.slice(dot + 1).toLowerCase();
}

/** Sorted, de-duplicated extensions for a server allow-list. Unknown ids contribute nothing. */
export function extensionsForCodecs(codecs: readonly string[]): string[] {
  const out = new Set<string>();
  for (const codec of codecs) {
    for (const extension of CODEC_EXTENSIONS[codec.trim().toLowerCase()] ?? []) out.add(extension);
  }
  return [...out].sort();
}

/**
 * The extension list to offer: the server's, or the reference set when the server named none (an
 * empty `ALLOWED_CODECS` with only unknown ids, or no `/server/info` yet).
 */
export function audioExtensions(codecs: readonly string[]): string[] {
  const offered = extensionsForCodecs(codecs);
  return offered.length > 0 ? offered : extensionsForCodecs(DEFAULT_ALLOWED_CODECS);
}

export function isKnownAudioFile(filename: string): boolean {
  return AUDIO_EXTENSIONS.has(extensionOfFile(filename));
}

export function isSupportedAudioFile(filename: string, allowed: ReadonlySet<string>): boolean {
  const extension = extensionOfFile(filename);
  return extension !== '' && allowed.has(extension);
}

export interface PathSelection {
  /** Files to queue, in the order they were found. */
  files: string[];
  /** Audio files the server would refuse; reported once, as a count. */
  skipped: number;
}

/**
 * Splits a selection into what to queue and what to count.
 *
 * `skipped` counts *audio* the server would reject, because that is the only thing the user
 * meant to add. Cover art, `.cue`/`.log` sidecars, `track.flac.part` leftovers and extensionless
 * files are ignored silently: announcing thousands of unimported JPEGs would be noise, not
 * information (`design/DESIGN.md` §7).
 */
export function selectSupported(filenames: readonly string[], allowed: ReadonlySet<string>): PathSelection {
  const files: string[] = [];
  let skipped = 0;
  for (const filename of filenames) {
    if (isSupportedAudioFile(filename, allowed)) files.push(filename);
    else if (isKnownAudioFile(filename)) skipped += 1;
  }
  return { files, skipped };
}
