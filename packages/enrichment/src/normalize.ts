/**
 * Name/title normalisation for provider fallback matching (ADR-0029). A fallback result is
 * accepted only when its normalised name equals the stored one, so homonyms and near matches are
 * rejected instead of being guessed.
 */
export function normalizeMatchText(value: string): string {
  return value
    .normalize('NFKD')
    .replace(/\p{M}+/gu, '')
    .toLowerCase()
    .replace(/&/gu, ' and ')
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .trim()
    .replace(/\s+/g, ' ');
}

/** True when both values are non-empty and normalise to the same key. */
export function matchNames(left: string, right: string): boolean {
  const a = normalizeMatchText(left);
  const b = normalizeMatchText(right);
  return a.length > 0 && a === b;
}
