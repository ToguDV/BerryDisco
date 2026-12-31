/**
 * LRC parsing (ADR-0032). LRCLIB returns synced lyrics as LRC text: one or more `[mm:ss.xx]`
 * timestamps before the line text, with optional ID tags (`[ar:…]`, `[ti:…]`, `[offset:…]`) and
 * optional enhanced word timings (`<mm:ss.xx>` inline).
 *
 * The parser is pure and deterministic: it ignores ID tags, applies a global `[offset:…]` to
 * every timestamp, strips word-level tags, expands a line carrying multiple timestamps into one
 * entry per timestamp, sorts by time (stable on ties), drops empty and duplicate entries and caps
 * the result at `LYRICS_MAX_LINES`. Lines without a leading timestamp (credits, stray text) are
 * dropped rather than given invented times.
 */
import type { LyricsLine } from '@berrydisco/contracts';
import { LYRICS_MAX_LINE_CHARS, LYRICS_MAX_LINES, stripControlChars } from './text.js';

const TIMESTAMP_PREFIX = /^\[(\d{1,3}):(\d{2})(?:[.:](\d{1,3}))?\]/;
const OFFSET_TAG = /^\[offset:\s*([+-]?\d+)\s*\]$/i;
const WORD_TAG = /<\d{1,3}:\d{2}(?:[.:]\d{1,3})?>/g;

function timestampMs(minutes: string, seconds: string, fraction: string | undefined): number | null {
  const mins = Number(minutes);
  const secs = Number(seconds);
  if (!Number.isFinite(mins) || !Number.isFinite(secs) || secs > 59) return null;
  let millis = 0;
  if (fraction !== undefined) {
    // `.5` = 500 ms, `.50` = 500 ms, `.500` = 500 ms.
    millis = Number(fraction.padEnd(3, '0').slice(0, 3));
  }
  return (mins * 60 + secs) * 1000 + millis;
}

function cleanLineText(value: string): string {
  const text = stripControlChars(value.replace(WORD_TAG, ''))
    .replace(/[ \t]+/g, ' ')
    .trim();
  if (text.length === 0) return '';
  return text.length > LYRICS_MAX_LINE_CHARS ? text.slice(0, LYRICS_MAX_LINE_CHARS).trimEnd() : text;
}

interface PendingLine {
  timeMs: number;
  text: string;
  order: number;
}

export function parseLrc(raw: string): LyricsLine[] {
  if (typeof raw !== 'string' || raw.length === 0) return [];
  const pending: PendingLine[] = [];
  let offsetMs = 0;
  let order = 0;
  for (const rawLine of raw.split(/\r\n?|\n/)) {
    const line = rawLine.trim();
    if (line.length === 0) continue;
    const offset = OFFSET_TAG.exec(line);
    if (offset) {
      const value = Number(offset[1]);
      if (Number.isSafeInteger(value)) offsetMs = value;
      continue;
    }
    const times: number[] = [];
    let rest = line;
    for (;;) {
      const match = TIMESTAMP_PREFIX.exec(rest);
      if (!match) break;
      const time = timestampMs(match[1]!, match[2]!, match[3]);
      if (time !== null) times.push(time);
      rest = rest.slice(match[0].length);
    }
    if (times.length === 0) continue;
    const text = cleanLineText(rest);
    if (text.length === 0) continue;
    for (const time of times) {
      pending.push({ timeMs: Math.max(0, time + offsetMs), text, order: order++ });
    }
  }
  pending.sort((a, b) => a.timeMs - b.timeMs || a.order - b.order);
  const seen = new Set<string>();
  const lines: LyricsLine[] = [];
  for (const row of pending) {
    const key = `${row.timeMs}\u0000${row.text}`;
    if (seen.has(key)) continue;
    seen.add(key);
    lines.push({ timeMs: row.timeMs, text: row.text });
    if (lines.length >= LYRICS_MAX_LINES) break;
  }
  return lines;
}
