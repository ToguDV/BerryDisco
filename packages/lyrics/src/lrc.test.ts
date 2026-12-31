import { describe, expect, it } from 'vitest';
import { parseLrc } from './lrc.js';
import { LYRICS_MAX_LINE_CHARS, LYRICS_MAX_LINES, sanitizeLyricsText } from './text.js';

describe('parseLrc', () => {
  it('parses centisecond, millisecond and whole-second timestamps in order', () => {
    const lrc = [
      '[00:12.50] Second line',
      '[00:01] First line',
      '[01:02.345] Third line',
      '[00:01.25] Between',
    ].join('\n');
    expect(parseLrc(lrc)).toEqual([
      { timeMs: 1_000, text: 'First line' },
      { timeMs: 1_250, text: 'Between' },
      { timeMs: 12_500, text: 'Second line' },
      { timeMs: 62_345, text: 'Third line' },
    ]);
  });

  it('handles fractional digits as tenths, hundredths and milliseconds', () => {
    const lrc = '[00:01.5] a\n[00:02.50] b\n[00:03.500] c\n[00:04.05] d';
    expect(parseLrc(lrc).map((line) => line.timeMs)).toEqual([1_500, 2_500, 3_500, 4_050]);
  });

  it('expands a line carrying multiple timestamps into one entry per timestamp', () => {
    const lrc = '[00:10.00][01:00.00] Chorus line';
    expect(parseLrc(lrc)).toEqual([
      { timeMs: 10_000, text: 'Chorus line' },
      { timeMs: 60_000, text: 'Chorus line' },
    ]);
  });

  it('ignores ID tags, blank lines and text without a timestamp', () => {
    const lrc = [
      '[ar:Queen]',
      '[ti:Bohemian Rhapsody]',
      '[al:A Night at the Opera]',
      '[length: 05:55]',
      '',
      'Some stray credit line',
      '[00:00.05] Is this the real life?',
    ].join('\n');
    expect(parseLrc(lrc)).toEqual([{ timeMs: 50, text: 'Is this the real life?' }]);
  });

  it('applies a global offset and clamps a negative result at zero', () => {
    expect(parseLrc('[offset:+500]\n[00:01.00] Later')).toEqual([
      { timeMs: 1_500, text: 'Later' },
    ]);
    expect(parseLrc('[offset:-500]\n[00:00.10] Early')).toEqual([
      { timeMs: 0, text: 'Early' },
    ]);
  });

  it('strips enhanced word-level timestamps and collapses whitespace', () => {
    const lrc = '[00:05.00] <00:05.00>Hello <00:05.40>world   again';
    expect(parseLrc(lrc)).toEqual([{ timeMs: 5_000, text: 'Hello world again' }]);
  });

  it('drops lines whose text is empty after cleaning and lines with invalid seconds', () => {
    const lrc = ['[00:01.00]', '[00:99.00] Not a minute', '[00:02.00] Kept'].join('\n');
    expect(parseLrc(lrc)).toEqual([{ timeMs: 2_000, text: 'Kept' }]);
  });

  it('deduplicates identical time and text and keeps the first order on ties', () => {
    const lrc = '[00:01.00] Same\n[00:01.00] Same\n[00:01.00] Other';
    expect(parseLrc(lrc)).toEqual([
      { timeMs: 1_000, text: 'Same' },
      { timeMs: 1_000, text: 'Other' },
    ]);
  });

  it('caps the line count and line length', () => {
    const many = Array.from({ length: LYRICS_MAX_LINES + 25 }, (_, i) => {
      const seconds = String(Math.floor(i / 60)).padStart(2, '0');
      const rest = String(i % 60).padStart(2, '0');
      return `[${seconds}:${rest}.00] line ${i}`;
    }).join('\n');
    const parsed = parseLrc(many);
    expect(parsed).toHaveLength(LYRICS_MAX_LINES);
    expect(parsed[0]).toEqual({ timeMs: 0, text: 'line 0' });

    const long = parseLrc(`[00:01.00] ${'x'.repeat(LYRICS_MAX_LINE_CHARS + 50)}`);
    expect(long[0]!.text).toHaveLength(LYRICS_MAX_LINE_CHARS);
  });

  it('returns an empty list for empty or non-LRC input', () => {
    expect(parseLrc('')).toEqual([]);
    expect(parseLrc('just some prose\nwithout timestamps')).toEqual([]);
    expect(parseLrc('[00:01.00] \u0000\u0001')).toEqual([]);
  });
});

describe('sanitizeLyricsText', () => {
  it('folds line endings, strips control characters and trims trailing blanks', () => {
    const raw = '\uFEFFLine one  \r\nLine two\rLine\u0007 three\t\u0000\n\n';
    expect(sanitizeLyricsText(raw, 1_000)).toBe('Line one\nLine two\nLine three');
  });

  it('returns null for non-strings and empty text', () => {
    expect(sanitizeLyricsText(null, 100)).toBeNull();
    expect(sanitizeLyricsText(42, 100)).toBeNull();
    expect(sanitizeLyricsText('  \n\t\n', 100)).toBeNull();
  });

  it('caps the length', () => {
    const text = sanitizeLyricsText('a'.repeat(50), 10);
    expect(text).toBe('a'.repeat(10));
    expect(sanitizeLyricsText('a'.repeat(50), 50)).toHaveLength(50);
  });
});
