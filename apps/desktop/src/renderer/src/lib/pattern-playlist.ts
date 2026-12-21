import { validateRules, type Genre, type SmartRules } from '@berrydisco/contracts';

export const PATTERN_DEFINITIONS = [
  { value: 'artist', label: 'By artist' },
  { value: 'genre', label: 'By genre' },
  { value: 'decade', label: 'By decade' },
  { value: 'format', label: 'By format' },
  { value: 'added', label: 'Recently added' },
  { value: 'played', label: 'Most played' },
] as const;

export type PlaylistPattern = (typeof PATTERN_DEFINITIONS)[number]['value'];

export const FORMAT_CHOICES = [
  { value: 'lossless', label: 'Lossless' },
  { value: 'flac', label: 'FLAC' },
  { value: 'mp3', label: 'MP3' },
  { value: 'aac', label: 'AAC' },
  { value: 'vorbis', label: 'Vorbis' },
  { value: 'opus', label: 'Opus' },
] as const;

export type FormatChoice = (typeof FORMAT_CHOICES)[number]['value'];

export const DECADE_STARTS = [1950, 1960, 1970, 1980, 1990, 2000, 2010, 2020] as const;
export const ADDED_DAYS = [7, 30, 90] as const;
export const PLAY_THRESHOLDS = [1, 5, 10, 25] as const;

export interface PatternValues {
  artists?: readonly string[];
  genres?: readonly Pick<Genre, 'slug' | 'name'>[];
  decadeStart?: number | null;
  format?: FormatChoice | '';
  days?: number | null;
  minPlays?: number | null;
}

export interface PatternPlaylist {
  name: string;
  rules: SmartRules;
}

export type PatternPlaylistResult = PatternPlaylist | { error: string };

/** `playlistCreateSchema.name` caps at 200 characters in `packages/contracts`. */
export const PLAYLIST_NAME_MAX = 200;

function boundedName(preferred: string, fallback: string): string {
  return preferred.length <= PLAYLIST_NAME_MAX ? preferred : fallback;
}

function uniqueArtists(values: readonly string[] | undefined): string[] {
  const seen = new Set<string>();
  const artists: string[] = [];
  for (const raw of values ?? []) {
    const name = raw.trim();
    if (!name || seen.has(name)) continue;
    seen.add(name);
    artists.push(name);
  }
  return artists;
}

function uniqueGenres(
  values: readonly Pick<Genre, 'slug' | 'name'>[] | undefined,
): Array<{ slug: string; name: string }> {
  const seen = new Set<string>();
  const genres: Array<{ slug: string; name: string }> = [];
  for (const raw of values ?? []) {
    const slug = raw.slug.trim();
    if (!slug || seen.has(slug)) continue;
    seen.add(slug);
    genres.push({ slug, name: raw.name.trim() || slug });
  }
  return genres;
}

function missing(message: string): { error: string } {
  return { error: message };
}

/**
 * Builds the smart-playlist body for one semi-automatic pattern. Pure: the dialog owns the
 * inputs and the server evaluates the generated `all` rule tree on every read. Every result
 * is checked with the contract's `validateRules` so a client-side pattern cannot drift from
 * the closed field/operator vocabulary.
 */
export function buildPatternPlaylist(
  pattern: PlaylistPattern,
  values: PatternValues,
): PatternPlaylistResult {
  let name: string;
  let rules: SmartRules;

  switch (pattern) {
    case 'artist': {
      const artists = uniqueArtists(values.artists);
      if (artists.length === 0) return missing('Select at least one artist.');
      if (artists.length > 50) return missing('Select at most 50 artists.');
      name =
        artists.length === 1
          ? boundedName(`By artist: ${artists[0]}`, 'By artist: 1 artist')
          : `By artist: ${artists.length} artists`;
      rules = { all: [{ field: 'artist', op: 'in', value: artists }] };
      break;
    }
    case 'genre': {
      const genres = uniqueGenres(values.genres);
      if (genres.length === 0) return missing('Select at least one genre.');
      if (genres.length > 50) return missing('Select at most 50 genres.');
      const genreNames = genres.map((genre) => genre.name).join(', ');
      const countLabel = `${genres.length} ${genres.length === 1 ? 'genre' : 'genres'}`;
      name = boundedName(`By genre: ${genreNames}`, `By genre: ${countLabel}`);
      rules = { all: [{ field: 'genre', op: 'in', value: genres.map((genre) => genre.slug) }] };
      break;
    }
    case 'decade': {
      const start = values.decadeStart;
      if (typeof start !== 'number' || !DECADE_STARTS.includes(start as (typeof DECADE_STARTS)[number])) {
        return missing('Select a decade.');
      }
      name = `${start}s`;
      rules = {
        all: [
          { field: 'year', op: 'gte', value: start },
          { field: 'year', op: 'lte', value: start + 9 },
        ],
      };
      break;
    }
    case 'format': {
      const choice = FORMAT_CHOICES.find((option) => option.value === values.format);
      if (!choice) return missing('Select a format.');
      name = choice.label;
      rules =
        choice.value === 'lossless'
          ? { all: [{ field: 'bitrateMode', op: 'eq', value: 'lossless' }] }
          : { all: [{ field: 'codec', op: 'eq', value: choice.value }] };
      break;
    }
    case 'added': {
      const days = values.days;
      if (typeof days !== 'number' || !ADDED_DAYS.includes(days as (typeof ADDED_DAYS)[number])) {
        return missing('Select a time range.');
      }
      name = `Added in the last ${days} days`;
      rules = { all: [{ field: 'addedAt', op: 'withinDays', value: days }] };
      break;
    }
    case 'played': {
      const minPlays = values.minPlays;
      if (
        typeof minPlays !== 'number' ||
        !PLAY_THRESHOLDS.includes(minPlays as (typeof PLAY_THRESHOLDS)[number])
      ) {
        return missing('Select a play threshold.');
      }
      name = `Played at least ${minPlays} times`;
      rules = { all: [{ field: 'playCount', op: 'gte', value: minPlays }] };
      break;
    }
    default: {
      const exhaustive: never = pattern;
      return missing(`Unknown pattern "${String(exhaustive)}".`);
    }
  }

  const errors = validateRules(rules);
  if (errors.length > 0) return missing(errors[0]?.message ?? 'Invalid rules.');
  return { name, rules };
}
