import { useEffect, useRef, useState, type ReactNode } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Diamond, ExternalLink } from 'lucide-react';
import type { Genre, Track } from '@berrydisco/contracts';
import { get, queryString, request, type Page } from '../lib/api';
import { canEnrichMetadata, canWriteTags } from '../lib/capabilities';
import { errorMessage } from '../lib/errors';
import { formatCount, formatDuration } from '../lib/format';
import { useEnrichmentPoll } from '../hooks/useEnrichmentPoll';
import { useTagWritePoll } from '../hooks/useTagWritePoll';
import {
  TAG_WRITE_TIMEOUT_MESSAGE,
  isTagWritePending,
  tagWriteFailedMessage,
  tagWriteUnsupportedMessage,
} from '../lib/tag-write';
import { flattenTracks, useTrackFeed } from '../hooks/useTracks';
import { useSessionState } from '../lib/session';
import { usePlayer } from '../store/player';
import { useUi } from '../store/ui';
import { Artwork } from '../components/Artwork';
import { EnrichmentPanel } from '../components/EnrichmentPanel';
import { Button, EmptyState, ErrorBanner, Field, PageHeader, SkeletonRows, cx } from '../components/ui';

function artistLine(track: Track): string {
  return track.artists.map((artist) => artist.name).join(', ') || track.albumArtistName;
}

function confidenceClass(confidence: Track['metadataConfidence']): string {
  if (confidence === 'high') return 'is-high';
  if (confidence === 'medium') return 'is-medium';
  return 'is-low';
}

function combinePollIntervals(
  first: number | false,
  second: number | false,
): number | false {
  if (first === false) return second;
  if (second === false) return first;
  return Math.min(first, second);
}

function ReviewEditor({
  track,
  canEnrich,
  canWrite,
  onAdvance,
  onSkip,
}: {
  track: Track;
  canEnrich: boolean;
  canWrite: boolean;
  onAdvance: (fromId: string) => void;
  onSkip: () => void;
}): ReactNode {
  const queryClient = useQueryClient();
  const [title, setTitle] = useState(track.title);
  const [artist, setArtist] = useState(track.artists[0]?.name ?? track.albumArtistName);
  const [album, setAlbum] = useState(track.albumTitle);
  const [year, setYear] = useState(track.year === null ? '' : String(track.year));
  const [trackNo, setTrackNo] = useState(track.trackNo ? String(track.trackNo) : '');
  const [genreId, setGenreId] = useState(track.genreId ?? '');
  const [error, setError] = useState<string | null>(null);
  const [saveStatus, setSaveStatus] = useState<'idle' | 'saving' | 'failed' | 'unsupported'>('idle');
  const [writeStatus, setWriteStatus] = useState(track.tagWriteStatus ?? 'none');
  const [writeError, setWriteError] = useState<string | null>(track.tagWriteError ?? null);
  const lastPatchRef = useRef<Record<string, unknown> | null>(null);

  const genres = useQuery({
    queryKey: ['genres', 'all'],
    queryFn: () => get<Page<Genre>>(`/genres${queryString({ limit: 200, sort: 'title' })}`),
    staleTime: 5 * 60_000,
  });

  const enrichmentPoll = useEnrichmentPoll(canEnrich, track.id);
  const tagPollRef = useRef<ReturnType<typeof useTagWritePoll> | null>(null);
  const detail = useQuery({
    queryKey: ['track', track.id],
    queryFn: () => get<Track>(`/tracks/${track.id}`),
    enabled: canEnrich || (canWrite && saveStatus === 'saving'),
    retry: false,
    refetchInterval: (query) =>
      combinePollIntervals(
        enrichmentPoll(query.state.data?.enrichment != null),
        tagPollRef.current?.intervalFor(query.state.data?.tagWriteStatus) ?? false,
      ),
  });
  const tagPoll = useTagWritePoll(canWrite, track.id, detail.data?.tagWriteStatus);
  tagPollRef.current = tagPoll;

  const enrichment = detail.data?.enrichment ?? null;

  useEffect(() => {
    const current = detail.data ?? track;
    setWriteStatus(current.tagWriteStatus ?? 'none');
    setWriteError(current.tagWriteError ?? null);
  }, [detail.data, track]);
  const sourceItems: Array<{ label: string; url?: string }> = [];
  if (enrichment) {
    if (enrichment.source === 'musicbrainz') {
      sourceItems.push({
        label: 'MusicBrainz',
        url: enrichment.musicbrainzId
          ? `https://musicbrainz.org/recording/${enrichment.musicbrainzId}`
          : undefined,
      });
    }
    if (enrichment.source === 'deezer' || typeof enrichment.deezerId === 'number') {
      sourceItems.push({
        label: 'Deezer',
        url:
          typeof enrichment.deezerId === 'number'
            ? `https://www.deezer.com/track/${enrichment.deezerId}`
            : undefined,
      });
    }
  }

  const applySavedTrack = (updated: Track): void => {
    usePlayer.getState().updateTrack(updated);
    queryClient.setQueryData(['track', track.id], updated);
    void queryClient.invalidateQueries({
      predicate: (candidate) =>
        candidate.queryKey[0] !== 'session' && candidate.queryKey[0] !== 'uploads',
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
    onAdvance(track.id);
  };

  const save = useMutation({
    mutationFn: async () => {
      const trimmedTitle = title.trim();
      const trimmedArtist = artist.trim();
      const trimmedAlbum = album.trim();
      if (!trimmedTitle || !trimmedArtist || !trimmedAlbum) {
        throw new Error('validation_failed');
      }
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
      if (trimmedTitle !== track.title) body.title = trimmedTitle;
      if (trimmedArtist !== (track.artists[0]?.name ?? track.albumArtistName)) {
        body.artist = trimmedArtist;
      }
      if (trimmedAlbum !== track.albumTitle) body.album = trimmedAlbum;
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
      onAdvance(track.id);
    }
  }, [writeStatus, saveStatus, onAdvance, track.id]);

  const tagStatus = writeStatus;
  const pendingTagWrite = canWrite && isTagWritePending(tagStatus);
  const showTimeout = pendingTagWrite && tagPoll.timedOut;
  const showSaving =
    !showTimeout &&
    (save.isPending || retryWrite.isPending || saveStatus === 'saving' || pendingTagWrite);
  const showFailed = saveStatus === 'failed' || (canWrite && tagStatus === 'failed');
  const showUnsupported =
    saveStatus === 'unsupported' || (canWrite && tagStatus === 'unsupported');

  return (
    <div className="editor-card">
      <div className="editor-top">
        <Artwork
          title={track.title}
          seed={track.albumId}
          trackId={track.id}
          hasCover={track.hasCover}
          size="row"
        />
        <div className="editor-meta">
          <b>{track.title}</b>
          <span>
            {artistLine(track)} · {track.albumTitle}
          </span>
          <span className="editor-meta-facts t-numeric-xs">
            {track.container.toUpperCase()} · {formatDuration(track.durationMs)} ·{' '}
            {track.metadataConfidence} confidence
          </span>
        </div>
      </div>

      <form
        className="editor-form"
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
        <div className="field-2">
          <Field label="Album">
            <input value={album} onChange={(event) => setAlbum(event.target.value)} />
          </Field>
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
        </div>
        <div className="field-2">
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
        </div>
        {error ? <ErrorBanner message={error} /> : null}
        {showTimeout ? (
          <ErrorBanner
            message={TAG_WRITE_TIMEOUT_MESSAGE}
            onRetry={() => {
              tagPoll.reset();
              void detail.refetch();
            }}
          />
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
        <div className="editor-actions">
          <Button variant="secondary" onClick={onSkip} disabled={save.isPending}>
            Skip
          </Button>
          <Button type="submit" variant="primary" loading={save.isPending || retryWrite.isPending}>
            Save &amp; next
          </Button>
        </div>
      </form>

      {sourceItems.length > 0 ? (
        <div className="source-pills">
          {sourceItems.map((item) =>
            item.url ? (
              <a key={item.label} className="metadata-link" href={item.url}>
                {item.label}
                <ExternalLink className="ic-sm" aria-hidden />
              </a>
            ) : (
              <span key={item.label} className="pill pill-aqua">
                {item.label}
              </span>
            ),
          )}
        </div>
      ) : null}

      {detail.error ? (
        <ErrorBanner
          message={errorMessage(detail.error instanceof Error ? detail.error.message : null)}
          onRetry={() => void detail.refetch()}
        />
      ) : null}

      {canEnrich ? (
        <EnrichmentPanel
          entityType="track"
          entityId={track.id}
          enrichment={enrichment}
          onEnriched={() => {
            void queryClient.invalidateQueries({ queryKey: ['track', track.id] });
          }}
        />
      ) : null}
    </div>
  );
}

export function NeedsReviewPage(): ReactNode {
  const feed = useTrackFeed({ metadataConfidence: 'low', limit: 100 });
  const tracks = flattenTracks(feed.data);
  const session = useSessionState();
  const canEnrich = canEnrichMetadata(session?.serverInfo);
  const canWrite = canWriteTags(session?.serverInfo);
  const [selectedId, setSelectedId] = useState<string | null>(null);

  const selectedTrack = tracks.find((track) => track.id === selectedId) ?? tracks[0] ?? null;

  const advanceFrom = (fromId: string): void => {
    if (tracks.length <= 1) {
      setSelectedId(tracks[0]?.id ?? null);
      return;
    }
    const index = tracks.findIndex((track) => track.id === fromId);
    const next = tracks[(index + 1) % tracks.length] ?? tracks[0];
    setSelectedId(next?.id ?? null);
  };

  return (
    <div className="route review-page">
      <PageHeader
        title="Needs review"
        eyebrow={
          <>
            <span className="num">CURATION</span> · needs review
          </>
        }
        facts={
          feed.isSuccess ? (
            <span className="t-numeric-md">{formatCount(tracks.length)} tracks</span>
          ) : undefined
        }
      />

      {feed.error ? (
        <ErrorBanner
          message={errorMessage(feed.error instanceof Error ? feed.error.message : null)}
          onRetry={() => void feed.refetch()}
        />
      ) : null}

      {feed.isPending ? <SkeletonRows count={8} /> : null}

      {feed.isSuccess && tracks.length === 0 ? (
        <EmptyState icon={<Diamond className="icon-xl" aria-hidden />} title="Nothing to review" />
      ) : null}

      {tracks.length > 0 ? (
        <div className="review-grid">
          <div className="review-list-card">
            <table className="review-table" aria-label="Needs review">
              <thead>
                <tr>
                  <th scope="col">Track</th>
                  <th scope="col">Confidence</th>
                </tr>
              </thead>
              <tbody>
                {tracks.map((track) => {
                  const selected = selectedTrack?.id === track.id;
                  return (
                    <tr
                      key={track.id}
                      data-track-id={track.id}
                      className={cx('review-row', selected && 'is-selected')}
                      onClick={() => setSelectedId(track.id)}
                    >
                      <td>
                        <button
                          type="button"
                          className="review-row-btn"
                          aria-current={selected ? 'true' : undefined}
                          onClick={(event) => {
                            event.stopPropagation();
                            setSelectedId(track.id);
                          }}
                        >
                          <span className="sr-only">Review</span>{' '}
                          <Artwork
                            title={track.title}
                            seed={track.albumId}
                            trackId={track.id}
                            hasCover={track.hasCover}
                            size="thumb"
                          />
                          <span className="review-row-text">
                            <b>{track.title}</b>
                            <span>
                              {artistLine(track)} · {track.albumTitle}
                            </span>
                          </span>
                        </button>
                      </td>
                      <td>
                        <span className="review-conf">
                          <span className="review-conf-label t-numeric-xs">
                            {track.metadataConfidence}
                          </span>
                          <span className="review-conf-bar" aria-hidden>
                            <i className={confidenceClass(track.metadataConfidence)} />
                          </span>
                        </span>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>

            {feed.hasNextPage ? (
              <div className="load-more">
                <Button loading={feed.isFetchingNextPage} onClick={() => void feed.fetchNextPage()}>
                  Load more
                </Button>
              </div>
            ) : null}
          </div>

          {selectedTrack ? (
            <ReviewEditor
              key={selectedTrack.id}
              track={selectedTrack}
              canEnrich={canEnrich}
              canWrite={canWrite}
              onAdvance={advanceFrom}
              onSkip={() => advanceFrom(selectedTrack.id)}
            />
          ) : null}
        </div>
      ) : null}
    </div>
  );
}
