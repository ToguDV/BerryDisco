/* eslint-disable no-control-regex */
const BIDI_AND_ZERO_WIDTH = /[\u200b-\u200f\u202a-\u202e\u2066-\u2069\ufeff]/gu;
const CONTROL = /[\u0000-\u001f\u007f-\u009f]/gu;
const ILLEGAL = /[<>:"|?*]/g;
const RESERVED_WINDOWS = /^(con|prn|aux|nul|com[1-9]|lpt[1-9])(\..*)?$/i;

/**
 * SECURITY §6.2. Used for tag-derived path segments. Client-supplied filenames
 * never reach this function; they are display-only and sanitised separately.
 */
export function sanitizeSegment(input: string | null | undefined, fallback: string): string {
  let value = (input ?? '').normalize('NFC');
  value = value.replace(BIDI_AND_ZERO_WIDTH, '');
  value = value.replace(CONTROL, '');
  value = value.replace(/[/\\]/g, '_');
  value = value.replace(ILLEGAL, '_');
  value = value.replace(/_+/g, '_');
  value = value.replace(/^\./, '_.');
  value = value.replace(/[. ]+$/g, '');
  value = value.trim();

  if (RESERVED_WINDOWS.test(value)) value = `${value}_`;
  if (!value) value = fallback;

  return truncateScalars(value, 120);
}

/**
 * Display names (artist, album, track title) keep characters that are only
 * illegal in paths, such as `/` in AC/DC. Only control/bidi characters are
 * removed; `sanitizeSegment` runs separately when the name becomes a path.
 */
export function cleanDisplayName(
  input: string | null | undefined,
  fallback: string,
  maxScalars = 500,
): string {
  let value = (input ?? '').normalize('NFC');
  value = value.replace(BIDI_AND_ZERO_WIDTH, '');
  value = value.replace(CONTROL, ' ');
  value = value.replace(/\s+/g, ' ').trim();
  if (!value) return fallback;
  const scalars = [...value];
  if (scalars.length <= maxScalars) return value;
  return scalars.slice(0, maxScalars).join('');
}

/** Display-only sanitisation for `uploads.original_filename`. */
export function sanitizeDisplayFilename(input: string): string {
  let value = input.normalize('NFC').replace(BIDI_AND_ZERO_WIDTH, '').replace(CONTROL, ' ');
  value = value.replace(/[/\\]/g, '_').replace(/\s+/g, ' ').trim();
  if (!value) value = 'upload';
  return truncateScalars(value, 255);
}

export function truncateScalars(value: string, maxScalars: number): string {
  const scalars = [...value];
  if (scalars.length <= maxScalars && Buffer.byteLength(value, 'utf8') <= 200) return value;
  let out = '';
  for (const char of scalars) {
    if ([...out].length >= maxScalars || Buffer.byteLength(out + char, 'utf8') > 200) break;
    out += char;
  }
  return out || 'Unknown';
}

/** Key used for case-insensitive artist/album/genre uniqueness. */
export function normalizeNameKey(value: string): string {
  return value
    .normalize('NFKC')
    .toLocaleLowerCase('en-US')
    .replace(/\s+/g, ' ')
    .trim();
}

export function normalizeGenreKey(value: string): string {
  return value
    .normalize('NFKC')
    .toLocaleLowerCase('en-US')
    .replace(/&/g, ' and ')
    .replace(/[^a-z0-9]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

export function slugify(value: string): string {
  return normalizeGenreKey(value).replace(/\s+/g, '-') || 'unknown';
}

export function sortName(name: string): string {
  return name.replace(/^(the|a|an)\s+/i, '').trim() || name;
}
