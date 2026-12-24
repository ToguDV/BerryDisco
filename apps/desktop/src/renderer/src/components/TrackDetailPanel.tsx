import { useEffect, useRef, useState, type ReactNode } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Radio, Trash2, X } from 'lucide-react';
import type { Genre, Playlist, Track } from '@berrydisco/contracts';
import { get, newIdempotencyKey, request, queryString, type Page } from '../lib/api';
import { errorMessage } from '../lib/errors';
import { invalidatePlaylistQueries } from '../lib/query-invalidation';
import { useOverlayFocus } from '../lib/overlay-focus';
import { formatBitrate, formatBytes, formatCount, formatDate, formatDuration, formatSampleRate } from '../lib/format';
import { usePlayer } from '../store/player';
import { hasRecommendations } from '../lib/recommendations';
import { canEnrichMetadata, canWriteTags } from '../lib/capabilities';
import { useRadio } from '../hooks/useRadio';
import { useEnrichmentPoll } from '../hooks/useEnrichmentPoll';
import { useTagWritePoll } from '../hooks/useTagWritePoll';
import {
  TAG_WRITE_TIMEOUT_MESSAGE,
  isTagWritePending,
  tagWriteFailedMessage,
  tagWriteUnsupportedMessage,
} from '../lib/tag-write';
import { useSessionState } from '../lib/session';
import { useUi } from '../store/ui';
import { Artwork } from './Artwork';
import { DeleteTracksDialog } from './DeleteTracksDialog';
import { EnrichmentPanel } from './EnrichmentPanel';
import { Button, ErrorBanner, Field, IconButton, SkeletonRows } from './ui';

function combinePollIntervals(
  first: number | false,
  second: number | false,
): number | false {
  if (first === false) return second;
  if (second === false) return first;
  return Math.min(first, second);
}

export function TrackDetailPanel(): ReactNode {
  const panel = useUi((state) => state.panel);
  const trackId = useUi((state) => state.detailTrackId);
  const close = useUi((state) => state.closePanel);

  const session = useSessionState();
  const canEnrich = canEnrichMetadata(session?.serverInfo);
  const canWrite = canWriteTags(session?.serverInfo);
  const enrichmentPoll = useEnrichmentPoll(canEnrich, trackId ?? '');
  const tagPollRef = useRef<ReturnType<typeof useTagWritePoll> | null>(null);
  const track = useQuery({
    queryKey: ['track', trackId],
    queryFn: () => get<Track>(`/tracks/${trackId}`),
    enabled: panel === 'track' && Boolean(trackId),
    retry: false,
    refetchInterval: (query) =>
      combinePollIntervals(
        enrichmentPoll(query.state.data?.enrichment != null),
        tagPollRef.current?.intervalFor(query.state.data?.tagWriteStatus) ?? false,
      ),
  });
  const tagPoll = useTagWritePoll(canWrite, trackId ?? '', track.data?.tagWriteStatus);
  tagPollRef.current = tagPoll;
  const rootRef = useRef<HTMLElement>(null);
  const active = panel === 'track' && Boolean(trackId);
  useOverlayFocus({
    active,
    containerRef: rootRef,
    onEscape: close,
    restoreFocus: () => document.querySelector<HTMLElement>('.player-dock .dock-info'),
  });

  if (!active) return null;

  return (
    <>
      <div className="overlay-scrim" onClick={close} />
      <section
        className="drawer detail-panel"
        aria-label="Track details"
        role="dialog"
        aria-modal="true"
        ref={rootRef}
        tabIndex={-1}
      >
        <header className="drawer-head">
          <h2 className="t-title-md">Track</h2>
          <IconButton label="Close" size="sm" onClick={close}>
            <X className="icon" aria-hidden />
          </IconButton>
        </header>
        <div className="drawer-body detail-body">
          {track.isPending ? <SkeletonRows count={5} /> : null}
          {track.error ? (
            <ErrorBanner message={errorMessage(track.error instanceof Error ? track.error.message : null)} />
          ) : null}
          {track.data ? (
            <TrackDetailForm
              key={track.data.id}
              track={track.data}
              onClose={close}
              tagTimedOut={tagPoll.timedOut}
              onRetryTagWrite={() => {
                tagPoll.reset();
                void track.refetch();
              }}
            />
          ) : null}
        </div>
      </section>
    </>
  );
}

function TrackDetailForm({
  track,
  onClose,
  tagTimedOut,
  onRetryTagWrite,
}: {
  track: Track;
  onClose: () => void;
  tagTimedOut: boolean;
  onRetryTagWrite: () => void;
}): ReactNode {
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
  const [saveStatus, setSaveStatus] = useState<'idle' | 'saving' | 'failed' | 'unsupported'>('idle');
  const [writeStatus, setWriteStatus] = useState(track.tagWriteStatus ?? 'none');
  const [writeError, setWriteError] = useState<string | null>(track.tagWriteError ?? null);
  const lastPatchRef = useRef<Record<string, unknown> | null>(null);
  const session = useSessionState();
  const canWrite = canWriteTags(session?.serverInfo);

  useEffect(() => {
    setWriteStatus(track.tagWriteStatus ?? 'none');
    setWriteError(track.tagWriteError ?? null);
  }, [track.tagWriteStatus, track.tagWriteError]);
  const radio = useRadio({ type: 'track', id: track.id }, 'Radio', {
    onStarted: onClose,
    onEmpty: () => setError('No similar tracks to start radio'),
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

  const applySavedTrack = (updated: Track): void => {
    usePlayer.getState().updateTrack(updated);
    queryClient.setQueryData(['track', updated.id], updated);
    void queryClient.invalidateQueries({
      predicate: (candidate) => candidate.queryKey[0] !== 'session' && candidate.queryKey[0] !== 'uploads',
    });
    const status = updated.tagWriteStatus ?? 'none';
    setWriteStatus(status);
    setWriteError(updated.tagWriteError ?? null);
    if (canWrite && isTagWritePending(status)) {
      setSaveStatus('saving');
      return;
    }
    if (canWrite && status === 'failed') {
      setSaveStatus('failed');
      return;
    }
    if (canWrite && status === 'unsupported') {
      setSaveStatus('unsupported');
      return;
    }
    setSaveStatus('idle');
    useUi.getState().showToast('Track saved');
    onClose();
  };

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
      if (Object.keys(body).length === 0) return { updated: track, patch: null };
      const updated = await request<Track>('PATCH', `/tracks/${track.id}`, body);
      return { updated, patch: body };
    },
    onSuccess: ({ updated, patch }) => {
      if (patch) lastPatchRef.current = patch;
      applySavedTrack(updated);
    },
    onError: (mutationError) => {
      setError(errorMessage(mutationError instanceof Error ? mutationError.message : null));
    },
  });

  const retryWrite = useMutation({
    mutationFn: () =>
      request<Track>(
        'PATCH',
        `/tracks/${track.id}`,
        lastPatchRef.current ?? { title: track.title },
      ),
    onSuccess: (updated) => {
      setError(null);
      applySavedTrack(updated);
    },
    onError: (mutationError) => {
      setError(errorMessage(mutationError instanceof Error ? mutationError.message : null));
    },
  });

  useEffect(() => {
    if (saveStatus !== 'saving') return;
    if (isTagWritePending(writeStatus)) return;
    if (writeStatus === 'failed') {
      setSaveStatus('failed');
      return;
    }
    if (writeStatus === 'unsupported') {
      setSaveStatus('unsupported');
      return;
    }
    if (writeStatus === 'written') {
      setSaveStatus('idle');
      useUi.getState().showToast('Track saved');
      onClose();
    }
  }, [writeStatus, saveStatus, onClose]);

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
      invalidatePlaylistQueries(queryClient);
      useUi.getState().showToast('Added to playlist');
    },
    onError: (mutationError) => {
      setError(errorMessage(mutationError instanceof Error ? mutationError.message : null));
    },
  });

  const manualPlaylists = (playlists.data?.items ?? []).filter((playlist) => !playlist.isSmart);
  const tagStatus = writeStatus;
  const pendingTagWrite = canWrite && isTagWritePending(tagStatus);
  const showTimeout = pendingTagWrite && tagTimedOut;
  const showSaving =
    !showTimeout &&
    (save.isPending || retryWrite.isPending || saveStatus === 'saving' || pendingTagWrite);
  const showFailed = saveStatus === 'failed' || (canWrite && tagStatus === 'failed');
  const showUnsupported =
    saveStatus === 'unsupported' || (canWrite && tagStatus === 'unsupported');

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
        <div className="detail-identity-text">
          <div className="t-title-md">{track.title}</div>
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
        <div className="detail-fields">
          <Field label="Title">
            <input value={title} onChange={(event) => setTitle(event.target.value)} />
          </Field>
          <Field label="Artist">
            <input value={artist} onChange={(event) => setArtist(event.target.value)} />
          </Field>
          <Field label="Album">
            <input value={album} onChange={(event) => setAlbum(event.target.value)} />
          </Field>
        </div>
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
        {showTimeout ? (
          <ErrorBanner message={TAG_WRITE_TIMEOUT_MESSAGE} onRetry={onRetryTagWrite} />
        ) : null}
        {showFailed ? (
          <ErrorBanner
            message={tagWriteFailedMessage(writeError)}
            onRetry={() => {
              setError(null);
              retryWrite.mutate();
            }}
          />
        ) : null}
        {showUnsupported ? (
          <ErrorBanner message={tagWriteUnsupportedMessage(writeError)} />
        ) : null}
        {showSaving ? (
          <p className="t-body-sm dim" role="status">
            Saving tags to the file…
          </p>
        ) : null}
        <div className="form-actions">
          <Button type="submit" variant="primary" loading={save.isPending || retryWrite.isPending}>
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

      <section className="detail-section" aria-labelledby="detail-facts-title">
        <h3 id="detail-facts-title" className="t-label-xs">
          File
        </h3>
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
      </section>

      {canEnrichMetadata(session?.serverInfo) ? (
        <div className="detail-section">
          <EnrichmentPanel
            entityType="track"
            entityId={track.id}
            enrichment={track.enrichment ?? null}
            onEnriched={() => {
              void queryClient.invalidateQueries({ queryKey: ['track', track.id] });
            }}
          />
        </div>
      ) : null}

      <section className="detail-section detail-playlist" aria-labelledby="detail-playlist-title">
        <h3 id="detail-playlist-title" className="t-label-xs">
          Add to playlist
        </h3>
        <div className="inline-control">
          <select
            value={playlistId}
            onChange={(event) => setPlaylistId(event.target.value)}
            aria-label="Playlist"
          >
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
      </section>
    </>
  );
}
