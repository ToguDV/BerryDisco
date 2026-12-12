/**
 * What the picker offers is the server's answer, not a list in this file.
 *
 * `GET /server/info` → `limits.allowedCodecs` is the one source of truth (`docs/api/API.md`
 * §7.3), derived on the server from `ALLOWED_CODECS` (`packages/config`). This file translates
 * those ids into file extensions — the only place in the mobile client that does — so an
 * extension cannot drift from the server by itself.
 *
 * Extensions are a *pre-filter only*. The server decides by magic bytes
 * (`packages/fs/src/detect.ts`, `apps/worker/src/metadata.ts`) and answers `unsupported_codec`
 * for anything else, including an ALAC file renamed to `.mp3` (ADR-0005).
 */

/** The reference set, used until `/server/info` answers. Mirrors the `ALLOWED_CODECS` default. */
export const fallbackAllowedCodecs: readonly string[] = [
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
 * `vorbis`, `pcm` and `mp4` are aliases a deployment can put in `ALLOWED_CODECS`; they resolve to
 * the extension the file actually carries. The transcode codecs (`alac`, `wma`, `ape`, ADR-0021)
 * are offered only when the server advertises them in `allowedCodecs` — which it does only with
 * the cache enabled — so the fallback set below still excludes them. DSD is keyed twice: the
 * server advertises the *container* id `dsf` (`TRANSCODE_EXTENSIONS` in `packages/config`), while
 * `dsd` is the codec id in `packages/contracts` `CODECS`; both map to the same extensions.
 */
export const codecExtensions: Readonly<Record<string, readonly string[]>> = {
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

/**
 * Audio the server refuses. Counted as skipped rather than ignored, because the user meant to
 * add it. WMA, APE and DSD are named by the worker's own rejection (ADR-0005); the rest are
 * audio containers no BerryDisco version imports.
 */
const unsupportedAudioExtensions: ReadonlySet<string> = new Set([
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

const knownAudioExtensions: ReadonlySet<string> = new Set(
  Object.values(codecExtensions).flatMap((list) => list),
);

/** The filename's extension, lower-cased and without the dot; empty when it has none. */
export function extensionOfFilename(filename: string): string {
  const slash = filename.lastIndexOf('/');
  const backslash = filename.lastIndexOf('\\');
  const cut = Math.max(slash, backslash);
  const base = cut === -1 ? filename : filename.slice(cut + 1);
  const dot = base.lastIndexOf('.');
  // A leading dot is a hidden file's name, not an extension; a trailing dot is a name that ends
  // in one.
  if (dot <= 0 || dot === base.length - 1) return '';
  return base.slice(dot + 1).toLowerCase();
}

/** Sorted, de-duplicated extensions for a server allow-list. Unknown ids contribute nothing. */
export function extensionsForCodecs(codecs: Iterable<string>): string[] {
  const out = new Set<string>();
  for (const codec of codecs) {
    for (const extension of codecExtensions[codec.trim().toLowerCase()] ?? []) {
      out.add(extension);
    }
  }
  return [...out].sort();
}

/** The extension list to offer: the server's, or the reference set when nothing usable. */
export function audioExtensions(codecs: Iterable<string>): string[] {
  const offered = extensionsForCodecs(codecs);
  return offered.length > 0 ? offered : extensionsForCodecs(fallbackAllowedCodecs);
}

export function isKnownAudioFilename(filename: string): boolean {
  const extension = extensionOfFilename(filename);
  if (extension === '') return false;
  return knownAudioExtensions.has(extension) || unsupportedAudioExtensions.has(extension);
}

export function isSupportedAudioFilename(filename: string, allowed: ReadonlySet<string>): boolean {
  const extension = extensionOfFilename(filename);
  return extension !== '' && allowed.has(extension);
}

/** A picked selection, split into what to queue and how many files were refused. */
export type AudioFileSplit<T> = {
  supported: T[];
  /** Audio files the server would refuse. Announced once, as a count. */
  skipped: number;
};

/**
 * Splits a picker result into what to enqueue and what to count.
 *
 * `skipped` counts *audio* the server would reject, because that is the only thing the user
 * meant to add. Documents, `.cue`/`.log` sidecars and `track.flac.part` leftovers are ignored
 * silently: a folder of cover art should not produce a wall of numbers (`DESIGN.md` §7).
 */
export function splitAudioFiles<T>(
  files: Iterable<T>,
  filenameOf: (file: T) => string,
  allowedExtensions: ReadonlySet<string>,
): AudioFileSplit<T> {
  const supported: T[] = [];
  let skipped = 0;
  for (const file of files) {
    const name = filenameOf(file);
    if (isSupportedAudioFilename(name, allowedExtensions)) supported.push(file);
    else if (isKnownAudioFilename(name)) skipped += 1;
  }
  return { supported, skipped };
}

/**
 * The allow-list the picker offers, cached for the session.
 *
 * It starts on the reference set so the first tap opens a filtered dialog, and adopts the
 * server's answer when `/server/info` arrives. `adopt` ignores an empty list: a server that
 * answered badly must not blank the picker.
 */
export class CodecAllowList {
  private current: string[];
  private currentSet: Set<string>;
  private adopted = false;

  constructor(allowedCodecs: Iterable<string> = fallbackAllowedCodecs) {
    const next = audioExtensions(allowedCodecs);
    this.current = next;
    this.currentSet = new Set(next);
  }

  /** Extensions to hand the picker, sorted. */
  get extensions(): readonly string[] {
    return this.current;
  }

  /** The same list as a set, for splitting what the dialog actually returned. */
  get extensionSet(): ReadonlySet<string> {
    return this.currentSet;
  }

  /** True once the server's own list is in use; false while the fallback stands. */
  get fromServer(): boolean {
    return this.adopted;
  }

  adopt(allowedCodecs: Iterable<string>): void {
    const list = [...allowedCodecs];
    if (list.length === 0) return;
    const next = audioExtensions(list);
    this.current = next;
    this.currentSet = new Set(next);
    this.adopted = true;
  }
}
