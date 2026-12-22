import { useState, type ReactNode } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Radio, Trash2, X } from 'lucide-react';
import type { Genre, Playlist, Track } from '@berrydisco/contracts';
import { get, newIdempotencyKey, request, queryString, type Page } from '../lib/api';
import { errorMessage } from '../lib/errors';
import { formatBitrate, formatBytes, formatCount, formatDate, formatDuration, formatSampleRate } from '../lib/format';
import { usePlayer } from '../store/player';
import { hasRecommendations } from '../lib/recommendations';
import { canEnrichMetadata } from '../lib/capabilities';
import { useRadio } from '../hooks/useRadio';
import { useEnrichmentPoll } from '../hooks/useEnrichmentPoll';
import { useSessionState } from '../lib/session';
import { useUi } from '../store/ui';
import { Artwork } from './Artwork';
import { DeleteTracksDialog } from './DeleteTracksDialog';
import { EnrichmentPanel } from './EnrichmentPanel';
import { Button, ErrorBanner, Field, IconButton, SkeletonRows } from './ui';

export function TrackDetailPanel(): ReactNode {
  const panel = useUi((state) => state.panel);
  const trackId = useUi((state) => state.detailTrackId);
  const close = useUi((state) => state.closePanel);

  const session = useSessionState();
  const canEnrich = canEnrichMetadata(session?.serverInfo);
  const enrichmentPoll = useEnrichmentPoll(canEnrich, trackId ?? '');
  const track = useQuery({
    queryKey: ['track', trackId],
    queryFn: () => get<Track>(`/tracks/${trackId}`),
    enabled: panel === 'track' && Boolean(trackId),
    retry: false,
    refetchInterval: (query) => enrichmentPoll(query.state.data?.enrichment != null),
  });

  if (panel !== 'track' || !trackId) return null;

  return (
    <>
      <div className="overlay-scrim" onClick={close} />
      <section className="drawer detail-panel" aria-label="Track details">
        <header className="drawer-head">
          <h2 className="t-title-md">Track</h2>
          <IconButton label="Close" size="sm" onClick={close}>
            <X className="icon" aria-hidden />
          </IconButton>
        </header>
        <div className="drawer-body">
          {track.isPending ? <SkeletonRows count={5} /> : null}
          {track.error ? (
            <ErrorBanner message={errorMessage(track.error instanceof Error ? track.error.message : null)} />
          ) : null}
          {track.data ? <TrackDetailForm key={track.data.id} track={track.data} onClose={close} /> : null}
        </div>
      </section>
    </>
  );
}

function TrackDetailForm({ track, onClose }: { track: Track; onClose: () => void }): ReactNode {
  const queryClient = useQueryClient();
  const [title, setTitle] = useState(track.title);
  const [artist, setArtist] = useState(track.artists[0]?.name ?? track.albumArtistName);
  const [album, setAlbum] = useState(track.albumTitle);
  const [year, setYear] = useState(track.year === null ? '' : String(track.year));
  const [trackNo, setTrackNo] = useState(track.trackNo ? String(track.trackNo) : '');
  const [genreId, setGenreId] = useState(track.genreId ?? '');
  const [error, setError] = useState<string | null>(null);
  const [playlistId, setPlaylistId] = useState('');
  const [deleteOpen, setDeleteOpen] = useState(false);
  const session = useSessionState();
  const radio = useRadio({ type: 'track', id: track.id }, 'Radio', {
    onStarted: onClose,
    onError: (message) => setError(message),
  });

  const genres = useQuery({
    queryKey: ['genres', 'all'],
    queryFn: () => get<Page<Genre>>(`/genres${queryString({ limit: 200, sort: 'title' })}`),
    staleTime: 5 * 60_000,
  });

  const playlists = useQuery({
    queryKey: ['playlists', 'manual'],
    queryFn: () => get<Page<Playlist>>(`/playlists${queryString({ limit: 200, sort: 'title' })}`),
    staleTime: 60_000,
  });

  const save = useMutation({
    mutationFn: async () => {
      if (!title.trim()) throw new Error('validation_failed');
      if (!artist.trim()) throw new Error('validation_failed');
      if (!album.trim()) throw new Error('validation_failed');
      if (year.trim()) {
        const parsed = Number(year);
        if (!Number.isInteger(parsed) || parsed < 1000 || parsed > 9999) {
          throw new Error('validation_failed');
        }
      }
      if (trackNo.trim()) {
        const parsed = Number(trackNo);
        if (!Number.isInteger(parsed) || parsed < 0 || parsed > 999) {
          throw new Error('validation_failed');
        }
      }
      const body: Record<string, unknown> = {};
      if (title.trim() !== track.title) body.title = title.trim();
      if (artist.trim() !== (track.artists[0]?.name ?? track.albumArtistName) && artist.trim()) {
        body.artist = artist.trim();
      }
      if (album.trim() !== track.albumTitle) body.album = album.trim();
      const yearValue = year.trim() ? Number(year) : null;
      if (yearValue !== track.year) body.year = yearValue;
      const trackNoValue = trackNo.trim() ? Number(trackNo) : 0;
      if (trackNoValue !== track.trackNo) body.trackNo = trackNoValue;
      const genreValue = genreId || null;
      if (genreValue !== track.genreId) body.genreId = genreValue;
      if (Object.keys(body).length === 0) return track;
      return request<Track>('PATCH', `/tracks/${track.id}`, body);
    },
    onSuccess: (updated) => {
      usePlayer.getState().updateTrack(updated);
      queryClient.setQueryData(['track', track.id], updated);
      void queryClient.invalidateQueries({
        predicate: (candidate) => candidate.queryKey[0] !== 'session' && candidate.queryKey[0] !== 'uploads',
      });
      onClose();
      useUi.getState().showToast('Track saved');
    },
    onError: (mutationError) => {
      setError(errorMessage(mutationError instanceof Error ? mutationError.message : null));
    },
  });

  const addToPlaylist = useMutation({
    mutationFn: async () => {
      if (!playlistId) throw new Error('invalid_request');
      return request(
        'POST',
        `/playlists/${playlistId}/items`,
        { trackIds: [track.id] },
        { idempotencyKey: newIdempotencyKey() },
      );
    },
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ['playlist-items'] });
      void queryClient.invalidateQueries({ queryKey: ['playlist'] });
      void queryClient.invalidateQueries({ queryKey: ['playlists'] });
      useUi.getState().showToast('Added to playlist');
    },
    onError: (mutationError) => {
      setError(errorMessage(mutationError instanceof Error ? mutationError.message : null));
    },
  });

  const manualPlaylists = (playlists.data?.items ?? []).filter((playlist) => !playlist.isSmart);

  return (
    <>
      <div className="detail-identity">
        <Artwork
          title={track.title}
          seed={track.albumId}
          trackId={track.id}
          hasCover={track.hasCover}
          size="row"
        />
        <div>
          <div className="t-title-sm">{track.title}</div>
          <div className="t-body-sm dim">{track.albumArtistName}</div>
        </div>
      </div>

      <form
        className="detail-form"
        onSubmit={(event) => {
          event.preventDefault();
          setError(null);
          save.mutate();
        }}
      >
        <Field label="Title">
          <input value={title} onChange={(event) => setTitle(event.target.value)} />
        </Field>
        <Field label="Artist">
          <input value={artist} onChange={(event) => setArtist(event.target.value)} />
        </Field>
        <Field label="Album">
          <input value={album} onChange={(event) => setAlbum(event.target.value)} />
        </Field>
        <div className="form-row">
          <Field label="Year">
            <input
              type="number"
              inputMode="numeric"
              min={1000}
              max={9999}
              value={year}
              onChange={(event) => setYear(event.target.value)}
            />
          </Field>
          <Field label="Track no">
            <input
              type="number"
              inputMode="numeric"
              min={0}
              max={999}
              value={trackNo}
              onChange={(event) => setTrackNo(event.target.value)}
            />
          </Field>
          <Field label="Genre">
            <select value={genreId} onChange={(event) => setGenreId(event.target.value)}>
              <option value="">Unsorted</option>
              {(genres.data?.items ?? []).map((genre) => (
                <option key={genre.id} value={genre.id}>
                  {genre.name}
                </option>
              ))}
            </select>
          </Field>
        </div>
        {error ? <ErrorBanner message={error} /> : null}
        <div className="form-actions">
          <Button type="submit" variant="primary" loading={save.isPending}>
            Save changes
          </Button>
          {hasRecommendations(session?.serverInfo ?? undefined) ? (
            <Button
              variant="secondary"
              icon={<Radio className="icon" aria-hidden />}
              loading={radio.isPending}
              onClick={() => radio.mutate()}
            >
              Play radio
            </Button>
          ) : null}
          <Button
            variant="ghost"
            icon={<Trash2 className="icon" aria-hidden />}
            onClick={() => setDeleteOpen(true)}
          >
            Remove from library
          </Button>
        </div>
      </form>

      {deleteOpen ? (
        <DeleteTracksDialog
          trackIds={[track.id]}
          trackTitle={track.title}
          onClose={() => setDeleteOpen(false)}
        />
      ) : null}

      <dl className="facts-grid">
        <div>
          <dt className="t-label-xs">Format</dt>
          <dd className="t-numeric-md">
            {track.container.toUpperCase()} · {formatSampleRate(track.sampleRateHz)} · {track.channels} ch
          </dd>
        </div>
        <div>
          <dt className="t-label-xs">Bitrate</dt>
          <dd className="t-numeric-md">{formatBitrate(track.bitrateKbps)}</dd>
        </div>
        <div>
          <dt className="t-label-xs">Duration</dt>
          <dd className="t-numeric-md">{formatDuration(track.durationMs)}</dd>
        </div>
        <div>
          <dt className="t-label-xs">Size</dt>
          <dd className="t-numeric-md">{formatBytes(track.fileSizeBytes)}</dd>
        </div>
        <div>
          <dt className="t-label-xs">Plays</dt>
          <dd className="t-numeric-md">{formatCount(track.playCount)}</dd>
        </div>
        <div>
          <dt className="t-label-xs">Added</dt>
          <dd className="t-numeric-md">{formatDate(track.addedAt)}</dd>
        </div>
        <div>
          <dt className="t-label-xs">Confidence</dt>
          <dd className="t-numeric-md">{track.metadataConfidence}</dd>
        </div>
        <div>
          <dt className="t-label-xs">Disc</dt>
          <dd className="t-numeric-md">
            {track.discNo || '—'} / {track.trackNo || '—'}
          </dd>
        </div>
      </dl>

      {canEnrichMetadata(session?.serverInfo) ? (
        <EnrichmentPanel
          entityType="track"
          entityId={track.id}
          enrichment={track.enrichment ?? null}
          onEnriched={() => {
            void queryClient.invalidateQueries({ queryKey: ['track', track.id] });
          }}
        />
      ) : null}

      <div className="detail-playlist">
        <span className="t-label-xs">Add to playlist</span>
        <div className="inline-control">
          <select value={playlistId} onChange={(event) => setPlaylistId(event.target.value)} aria-label="Playlist">
            <option value="">Choose playlist</option>
            {manualPlaylists.map((playlist) => (
              <option key={playlist.id} value={playlist.id}>
                {playlist.name}
              </option>
            ))}
          </select>
          <Button
            onClick={() => {
              setError(null);
              addToPlaylist.mutate();
            }}
            loading={addToPlaylist.isPending}
            disabled={!playlistId}
          >
            Add
          </Button>
        </div>
      </div>
    </>
  );
}
