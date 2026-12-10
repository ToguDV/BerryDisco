export interface ByteRange {
  start: number;
  end: number;
}

/**
 * Parse a single HTTP `Range` header against a file of `size` bytes
 * (ADR-0010 names this module at 100% branch coverage).
 *
 * Returns:
 * - `null` when the header must be ignored and the whole file served
 *   (absent, not a `bytes=` unit, malformed, or a multi-range request —
 *   see docs/api/API.md: only single ranges are supported);
 * - `'unsatisfiable'` when a syntactically valid range cannot be
 *   satisfied for this size (caller answers 416);
 * - otherwise the inclusive `{start, end}` byte offsets, with `end`
 *   clamped to the last byte.
 */
export function parseRange(
  header: string | undefined,
  size: number,
): ByteRange | null | 'unsatisfiable' {
  if (!header) return null;
  if (!header.startsWith('bytes=')) return null;
  if (header.includes(',')) return null; // multi-range: serve the whole file, as documented.

  const match = /^bytes=(\d*)-(\d*)$/.exec(header);
  if (!match) return null;
  // Both capture groups always participate when the regex matches.
  const startRaw = match[1]!;
  const endRaw = match[2]!;
  if (!startRaw && !endRaw) return null;

  if (!startRaw) {
    const suffix = Number(endRaw);
    if (!Number.isFinite(suffix) || suffix <= 0) return 'unsatisfiable';
    const start = Math.max(0, size - suffix);
    return { start, end: size - 1 };
  }

  const start = Number(startRaw);
  if (!Number.isFinite(start) || start >= size) return 'unsatisfiable';
  const end = endRaw ? Number(endRaw) : size - 1;
  if (!Number.isFinite(end) || end < start) return 'unsatisfiable';
  return { start, end: Math.min(end, size - 1) };
}
