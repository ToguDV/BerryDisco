/**
 * Lyrics text limits and sanitisation (ADR-0032, `docs/SECURITY.md` §6.6).
 *
 * Provider text is untrusted input: every string is normalised (BOM stripped, CRLF folded to LF,
 * C0/C1 control characters except newline and tab dropped, trailing blanks trimmed) and capped
 * before it is stored or returned. The caps bound both the Postgres row and the JSON response.
 */

export const LYRICS_MAX_PLAIN_CHARS = 20_000;
export const LYRICS_MAX_SYNCED_CHARS = 40_000;
export const LYRICS_MAX_LINE_CHARS = 400;
export const LYRICS_MAX_LINES = 1_500;

/** C0/C1 control characters except newline (0x0A) and tab (0x09). */
function isDisallowedControl(code: number): boolean {
  return (
    code <= 0x08 ||
    code === 0x0b ||
    code === 0x0c ||
    (code >= 0x0e && code <= 0x1f) ||
    (code >= 0x7f && code <= 0x9f)
  );
}

export function stripControlChars(value: string): string {
  let out = '';
  for (const char of value) {
    const code = char.codePointAt(0);
    if (code === undefined || !isDisallowedControl(code)) out += char;
  }
  return out;
}

/** Returns sanitised UTF-8 text, or null when the value is not a string or nothing remains. */
export function sanitizeLyricsText(value: unknown, maxChars: number): string | null {
  if (typeof value !== 'string') return null;
  let text = stripControlChars(value.replace(/^\uFEFF/, '').replace(/\r\n?/g, '\n'));
  text = text
    .split('\n')
    .map((line) => line.replace(/[ \t]+$/, ''))
    .join('\n')
    .trim();
  if (text.length === 0) return null;
  if (text.length > maxChars) text = text.slice(0, maxChars).trimEnd();
  return text.length > 0 ? text : null;
}
