import { useState, type ReactNode } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Mic2, Tags } from 'lucide-react';
import type { Artist, Genre, Playlist } from '@berrydisco/contracts';
import { get, newIdempotencyKey, queryString, request, type Page } from '../lib/api';
import { errorMessage } from '../lib/errors';
import { plural } from '../lib/format';
import {
  ADDED_DAYS,
  DECADE_STARTS,
  FORMAT_CHOICES,
  PATTERN_DEFINITIONS,
  PLAY_THRESHOLDS,
  buildPatternPlaylist,
  type FormatChoice,
  type PatternValues,
  type PlaylistPattern,
} from '../lib/pattern-playlist';
import { useUi } from '../store/ui';
import { Button, EmptyState, ErrorBanner, Field, Modal, SkeletonRows } from './ui';

interface PatternPlaylistDialogProps {
  onClose: () => void;
  onSaved: (playlist: Playlist) => void;
}

export function PatternPlaylistDialog({ onClose, onSaved }: PatternPlaylistDialogProps): ReactNode {
  const queryClient = useQueryClient();
  const showToast = useUi((state) => state.showToast);
  const [pattern, setPattern] = useState<PlaylistPattern>('artist');
  const [customName, setCustomName] = useState<string | null>(null);
  const [selectedArtists, setSelectedArtists] = useState<string[]>([]);
  const [selectedGenres, setSelectedGenres] = useState<string[]>([]);
  const [decadeStart, setDecadeStart] = useState<number>(1990);
  const [format, setFormat] = useState<FormatChoice>('lossless');
  const [days, setDays] = useState<number>(30);
  const [minPlays, setMinPlays] = useState<number>(5);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const artists = useQuery({
    queryKey: ['artists', 'pattern-picker'],
    queryFn: () => get<Page<Artist>>(`/artists${queryString({ limit: 200, sort: 'title' })}`),
    enabled: pattern === 'artist',
    staleTime: 60_000,
  });

  const genres = useQuery({
    queryKey: ['genres', 'pattern-picker'],
    queryFn: () => get<Page<Genre>>(`/genres${queryString({ limit: 200, sort: 'title' })}`),
    enabled: pattern === 'genre',
    staleTime: 60_000,
  });

  const artistItems = artists.data?.items ?? [];
  const genreItems = genres.data?.items ?? [];
  const genreSelection = genreItems.filter((genre) => selectedGenres.includes(genre.slug));

  const values: PatternValues = {
    artists: selectedArtists,
    genres: genreSelection,
    decadeStart,
    format,
    days,
    minPlays,
  };
  const result = buildPatternPlaylist(pattern, values);
  const suggestedName = 'name' in result ? result.name : '';
  const name = customName ?? suggestedName;
  const canSubmit = !('error' in result) && name.trim().length > 0;

  const toggleArtist = (artistName: string): void => {
    setSelectedArtists((current) =>
      current.includes(artistName)
        ? current.filter((entry) => entry !== artistName)
        : [...current, artistName],
    );
  };

  const toggleGenre = (slug: string): void => {
    setSelectedGenres((current) =>
      current.includes(slug) ? current.filter((entry) => entry !== slug) : [...current, slug],
    );
  };

  const submit = async (): Promise<void> => {
    setError(null);
    const outcome = buildPatternPlaylist(pattern, values);
    if ('error' in outcome) {
      setError(outcome.error);
      return;
    }
    if (!name.trim()) {
      setError(errorMessage('validation_failed'));
      return;
    }
    setBusy(true);
    try {
      const saved = await request<Playlist>(
        'POST',
        '/playlists',
        { name: name.trim(), isSmart: true, rules: outcome.rules },
        { idempotencyKey: newIdempotencyKey() },
      );
      void queryClient.invalidateQueries({ queryKey: ['playlists'] });
      showToast('Playlist created');
      onSaved(saved);
    } catch (submitError) {
      setError(errorMessage(submitError instanceof Error ? submitError.message : null));
    } finally {
      setBusy(false);
    }
  };

  return (
    <Modal
      title="New playlist from pattern"
      onClose={onClose}
      wide
      footer={
        <>
          <Button variant="ghost" onClick={onClose}>
            Cancel
          </Button>
          <Button
            variant="primary"
            loading={busy}
            disabled={!canSubmit}
            onClick={() => void submit()}
          >
            Create playlist
          </Button>
        </>
      }
    >
      <form
        className="playlist-form"
        onSubmit={(event) => {
          event.preventDefault();
          void submit();
        }}
      >
        <Field label="Name">
          <input value={name} onChange={(event) => setCustomName(event.target.value)} />
        </Field>
        <Field label="Pattern">
          <select
            value={pattern}
            onChange={(event) => setPattern(event.target.value as PlaylistPattern)}
          >
            {PATTERN_DEFINITIONS.map((definition) => (
              <option key={definition.value} value={definition.value}>
                {definition.label}
              </option>
            ))}
          </select>
        </Field>

        {pattern === 'artist' ? (
          <div className="pattern-picker">
            {artists.isPending ? <SkeletonRows count={4} /> : null}
            {artists.error ? (
              <ErrorBanner
                message={errorMessage(artists.error instanceof Error ? artists.error.message : null)}
                onRetry={() => void artists.refetch()}
              />
            ) : null}
            {artists.isSuccess && artistItems.length === 0 ? (
              <EmptyState icon={<Mic2 className="icon-xl" aria-hidden />} title="No artists" />
            ) : null}
            {artistItems.length > 0 ? (
              <ul className="picker-list" aria-label="Artists">
                {artistItems.map((artist) => (
                  <li key={artist.id}>
                    <label className="picker-row">
                      <input
                        type="checkbox"
                        checked={selectedArtists.includes(artist.name)}
                        onChange={() => toggleArtist(artist.name)}
                      />
                      <span className="picker-main">
                        <span className="picker-title">{artist.name}</span>
                      </span>
                    </label>
                  </li>
                ))}
              </ul>
            ) : null}
          </div>
        ) : null}

        {pattern === 'genre' ? (
          <div className="pattern-picker">
            {genres.isPending ? <SkeletonRows count={4} /> : null}
            {genres.error ? (
              <ErrorBanner
                message={errorMessage(genres.error instanceof Error ? genres.error.message : null)}
                onRetry={() => void genres.refetch()}
              />
            ) : null}
            {genres.isSuccess && genreItems.length === 0 ? (
              <EmptyState icon={<Tags className="icon-xl" aria-hidden />} title="No genres" />
            ) : null}
            {genreItems.length > 0 ? (
              <ul className="picker-list" aria-label="Genres">
                {genreItems.map((genre) => (
                  <li key={genre.id}>
                    <label className="picker-row">
                      <input
                        type="checkbox"
                        checked={selectedGenres.includes(genre.slug)}
                        onChange={() => toggleGenre(genre.slug)}
                      />
                      <span className="picker-main">
                        <span className="picker-title">{genre.name}</span>
                      </span>
                    </label>
                  </li>
                ))}
              </ul>
            ) : null}
          </div>
        ) : null}

        {pattern === 'decade' ? (
          <Field label="Decade">
            <select value={decadeStart} onChange={(event) => setDecadeStart(Number(event.target.value))}>
              {DECADE_STARTS.map((start) => (
                <option key={start} value={start}>
                  {start}s
                </option>
              ))}
            </select>
          </Field>
        ) : null}

        {pattern === 'format' ? (
          <Field label="Format">
            <select value={format} onChange={(event) => setFormat(event.target.value as FormatChoice)}>
              {FORMAT_CHOICES.map((choice) => (
                <option key={choice.value} value={choice.value}>
                  {choice.label}
                </option>
              ))}
            </select>
          </Field>
        ) : null}

        {pattern === 'added' ? (
          <Field label="Added">
            <select value={days} onChange={(event) => setDays(Number(event.target.value))}>
              {ADDED_DAYS.map((option) => (
                <option key={option} value={option}>
                  {option} days
                </option>
              ))}
            </select>
          </Field>
        ) : null}

        {pattern === 'played' ? (
          <Field label="Plays">
            <select value={minPlays} onChange={(event) => setMinPlays(Number(event.target.value))}>
              {PLAY_THRESHOLDS.map((threshold) => (
                <option key={threshold} value={threshold}>
                  {plural(threshold, 'play')}
                </option>
              ))}
            </select>
          </Field>
        ) : null}

        {error ? <ErrorBanner message={error} /> : null}
      </form>
    </Modal>
  );
}
