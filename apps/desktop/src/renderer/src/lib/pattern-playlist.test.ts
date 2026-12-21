import { describe, expect, it } from 'vitest';
import { playlistCreateSchema, validateRules } from '@berrydisco/contracts';
import { buildPatternPlaylist, type PatternPlaylist } from './pattern-playlist';

function expectPlaylist(result: ReturnType<typeof buildPatternPlaylist>): PatternPlaylist {
  expect('error' in result).toBe(false);
  if ('error' in result) throw new Error(result.error);
  expect(validateRules(result.rules)).toEqual([]);
  expect(() =>
    playlistCreateSchema.parse({ name: result.name, isSmart: true, rules: result.rules }),
  ).not.toThrow();
  return result;
}

describe('buildPatternPlaylist', () => {
  it('builds artist rules from one or more names with the suggested names', () => {
    const single = expectPlaylist(buildPatternPlaylist('artist', { artists: ['Aphex Twin'] }));
    expect(single).toEqual({
      name: 'By artist: Aphex Twin',
      rules: { all: [{ field: 'artist', op: 'in', value: ['Aphex Twin'] }] },
    });

    const many = expectPlaylist(
      buildPatternPlaylist('artist', { artists: ['Aphex Twin', 'Autechre', 'Aphex Twin', ' '] }),
    );
    expect(many).toEqual({
      name: 'By artist: 2 artists',
      rules: { all: [{ field: 'artist', op: 'in', value: ['Aphex Twin', 'Autechre'] }] },
    });
  });

  it('builds genre rules from slugs while naming the playlist with display names', () => {
    const result = expectPlaylist(
      buildPatternPlaylist('genre', {
        genres: [
          { slug: 'ambient', name: 'Ambient' },
          { slug: 'drum-and-bass', name: 'Drum & Bass' },
        ],
      }),
    );
    expect(result).toEqual({
      name: 'By genre: Ambient, Drum & Bass',
      rules: { all: [{ field: 'genre', op: 'in', value: ['ambient', 'drum-and-bass'] }] },
    });
  });

  it('builds inclusive decade ranges from the start year', () => {
    const eighties = expectPlaylist(buildPatternPlaylist('decade', { decadeStart: 1980 }));
    expect(eighties).toEqual({
      name: '1980s',
      rules: {
        all: [
          { field: 'year', op: 'gte', value: 1980 },
          { field: 'year', op: 'lte', value: 1989 },
        ],
      },
    });

    const twenties = expectPlaylist(buildPatternPlaylist('decade', { decadeStart: 2020 }));
    expect(twenties.name).toBe('2020s');
    expect(twenties.rules).toEqual({
      all: [
        { field: 'year', op: 'gte', value: 2020 },
        { field: 'year', op: 'lte', value: 2029 },
      ],
    });
  });

  it.each([
    ['lossless', 'Lossless', { field: 'bitrateMode', op: 'eq', value: 'lossless' }],
    ['flac', 'FLAC', { field: 'codec', op: 'eq', value: 'flac' }],
    ['mp3', 'MP3', { field: 'codec', op: 'eq', value: 'mp3' }],
    ['aac', 'AAC', { field: 'codec', op: 'eq', value: 'aac' }],
    ['vorbis', 'Vorbis', { field: 'codec', op: 'eq', value: 'vorbis' }],
    ['opus', 'Opus', { field: 'codec', op: 'eq', value: 'opus' }],
  ] as const)('builds the %s format rule', (format, label, rule) => {
    const result = expectPlaylist(buildPatternPlaylist('format', { format }));
    expect(result).toEqual({ name: label, rules: { all: [rule] } });
  });

  it('builds recently added rules for each day window', () => {
    for (const days of [7, 30, 90]) {
      const result = expectPlaylist(buildPatternPlaylist('added', { days }));
      expect(result).toEqual({
        name: `Added in the last ${days} days`,
        rules: { all: [{ field: 'addedAt', op: 'withinDays', value: days }] },
      });
    }
  });

  it('builds most-played rules for each threshold', () => {
    for (const minPlays of [1, 5, 10, 25]) {
      const result = expectPlaylist(buildPatternPlaylist('played', { minPlays }));
      expect(result).toEqual({
        name: `Played at least ${minPlays} times`,
        rules: { all: [{ field: 'playCount', op: 'gte', value: minPlays }] },
      });
    }
  });

  it('keeps generated artist names within the 200-character playlist limit', () => {
    const longArtist = 'A'.repeat(300);
    const single = expectPlaylist(buildPatternPlaylist('artist', { artists: [longArtist] }));
    expect(single.name).toBe('By artist: 1 artist');
    expect(single.name.length).toBeLessThanOrEqual(200);
    expect(single.rules).toEqual({ all: [{ field: 'artist', op: 'in', value: [longArtist] }] });

    const atLimit = 'A'.repeat(200 - 'By artist: '.length);
    expect(expectPlaylist(buildPatternPlaylist('artist', { artists: [atLimit] })).name).toBe(
      `By artist: ${atLimit}`,
    );
    const oneOver = `${atLimit}A`;
    expect(expectPlaylist(buildPatternPlaylist('artist', { artists: [oneOver] })).name).toBe(
      'By artist: 1 artist',
    );
  });

  it('falls back to a genre count when joined genre names exceed 200 characters', () => {
    const genres = Array.from({ length: 50 }, (_, index) => ({
      slug: `genre-${index}`,
      name: `Genre Name ${String(index).padStart(2, '0')}`,
    }));
    const fifty = expectPlaylist(buildPatternPlaylist('genre', { genres }));
    expect(fifty.name).toBe('By genre: 50 genres');
    expect(fifty.name.length).toBeLessThanOrEqual(200);
    expect(fifty.rules).toEqual({
      all: [{ field: 'genre', op: 'in', value: genres.map((genre) => genre.slug) }],
    });

    const oneLong = expectPlaylist(
      buildPatternPlaylist('genre', { genres: [{ slug: 'long', name: 'G'.repeat(300) }] }),
    );
    expect(oneLong.name).toBe('By genre: 1 genre');

    const twoLong = expectPlaylist(
      buildPatternPlaylist('genre', {
        genres: [
          { slug: 'a', name: 'A'.repeat(150) },
          { slug: 'b', name: 'B'.repeat(150) },
        ],
      }),
    );
    expect(twoLong.name).toBe('By genre: 2 genres');
  });

  it('returns an error when each pattern has no usable values', () => {
    expect(buildPatternPlaylist('artist', { artists: [] })).toEqual({
      error: 'Select at least one artist.',
    });
    expect(buildPatternPlaylist('artist', { artists: ['  '] })).toEqual({
      error: 'Select at least one artist.',
    });
    expect(buildPatternPlaylist('genre', { genres: [] })).toEqual({
      error: 'Select at least one genre.',
    });
    expect(buildPatternPlaylist('decade', { decadeStart: null })).toEqual({
      error: 'Select a decade.',
    });
    expect(buildPatternPlaylist('format', { format: '' })).toEqual({
      error: 'Select a format.',
    });
    expect(buildPatternPlaylist('added', { days: null })).toEqual({
      error: 'Select a time range.',
    });
    expect(buildPatternPlaylist('played', { minPlays: null })).toEqual({
      error: 'Select a play threshold.',
    });
  });

  it('rejects values outside the offered choices and the contract array cap', () => {
    expect(buildPatternPlaylist('artist', { artists: Array.from({ length: 51 }, (_, i) => `A${i}`) })).toEqual({
      error: 'Select at most 50 artists.',
    });
    expect(buildPatternPlaylist('decade', { decadeStart: 1995 })).toEqual({
      error: 'Select a decade.',
    });
    expect(buildPatternPlaylist('added', { days: 14 })).toEqual({
      error: 'Select a time range.',
    });
    expect(buildPatternPlaylist('played', { minPlays: 3 })).toEqual({
      error: 'Select a play threshold.',
    });
    expect(buildPatternPlaylist('format', { format: 'wma' as never })).toEqual({
      error: 'Select a format.',
    });
  });
});
