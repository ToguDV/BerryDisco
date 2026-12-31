import { useEffect, useMemo, useRef, useState, type KeyboardEvent, type ReactNode } from 'react';
import { useNavigate } from 'react-router-dom';
import {
  AudioLines,
  ChevronDown,
  ChevronUp,
  Disc3,
  Ellipsis,
  Info,
  MicVocal,
  Pause,
  Play,
  Radio,
  RefreshCw,
  Repeat,
  Repeat1,
  Shuffle,
  SkipBack,
  SkipForward,
  Trash2,
  Volume2,
  Keyboard,
  X,
} from 'lucide-react';
import { formatBitrate, formatDuration, formatSampleRate } from '../lib/format';
import { accentForSeed, accentToken } from '../lib/afterglow';
import { artworkIndex, trackCoverUrl } from '../lib/media';
import { buildWave } from '../lib/waveform';
import { hasRecommendations, reasonLabel } from '../lib/recommendations';
import { canViewLyrics } from '../lib/capabilities';
import { lyricsStatus } from '../lib/lyrics';
import { useMediaBaseUrl, useSessionState } from '../lib/session';
import { currentTrack, queueDisplayOrder, usePlayer } from '../store/player';
import { useUi } from '../store/ui';
import { useRadio } from '../hooks/useRadio';
import { useLyrics, useRefreshLyrics } from '../hooks/useLyrics';
import { useOverlayFocus } from '../lib/overlay-focus';
import { TrackArtwork } from './Artwork';
import { LyricsSubtitle, NowPlayingLyrics } from './NowPlayingLyrics';
import { Vinyl } from './Vinyl';
import { ErrorBanner, IconButton, ToastHost } from './ui';

export function NowPlaying(): ReactNode {
  const panel = useUi((state) => state.panel);
  const closePanel = useUi((state) => state.closePanel);
  const openTrack = useUi((state) => state.openTrack);
  const navigate = useNavigate();
  const track = usePlayer(currentTrack);
  const queue = usePlayer((state) => state.queue);
  const index = usePlayer((state) => state.index);
  const isPlaying = usePlayer((state) => state.isPlaying);
  const currentMs = usePlayer((state) => state.currentMs);
  const durationMs = usePlayer((state) => state.durationMs);
  const volume = usePlayer((state) => state.volume);
  const repeatMode = usePlayer((state) => state.repeatMode);
  const shuffle = usePlayer((state) => state.shuffle);
  const shuffleOrder = usePlayer((state) => state.shuffleOrder);
  const reasons = usePlayer((state) => state.reasons);
  const contextLabel = usePlayer((state) => state.contextLabel);
  const error = usePlayer((state) => state.error);
  const toggle = usePlayer((state) => state.toggle);
  const next = usePlayer((state) => state.next);
  const previous = usePlayer((state) => state.previous);
  const cycleRepeat = usePlayer((state) => state.cycleRepeat);
  const setShuffle = usePlayer((state) => state.setShuffle);
  const setVolume = usePlayer((state) => state.setVolume);
  const seek = usePlayer((state) => state.seek);
  const setError = usePlayer((state) => state.setError);
  const setPlaying = usePlayer((state) => state.setPlaying);
  const playQueue = usePlayer((state) => state.playQueue);
  const moveDisplayed = usePlayer((state) => state.moveDisplayed);
  const removeAt = usePlayer((state) => state.removeAt);
  const clearQueue = usePlayer((state) => state.clearQueue);
  const snapshotQueue = usePlayer((state) => state.snapshotQueue);
  const restoreQueue = usePlayer((state) => state.restoreQueue);
  const showToast = useUi((state) => state.showToast);
  const mediaBaseUrl = useMediaBaseUrl();
  const session = useSessionState();
  const [radioEmpty, setRadioEmpty] = useState(false);
  const [radioError, setRadioError] = useState<string | null>(null);
  const [lyricsMode, setLyricsMode] = useState(false);
  const rootRef = useRef<HTMLElement>(null);
  const radioEnabled = hasRecommendations(session?.serverInfo ?? undefined);
  const lyricsEnabled = canViewLyrics(session?.serverInfo ?? undefined);
  // Prefetches on play (the component is mounted with the shell), so the overlay opens to a row
  // that is already cached or already being fetched by the worker (ADR-0032).
  const { query: lyricsQuery } = useLyrics(track?.id ?? null);
  const lyrics = lyricsQuery.data ?? null;
  const lyricsState = lyricsStatus({
    enabled: lyricsEnabled,
    trackId: track?.id ?? null,
    data: lyricsQuery.data,
    error: lyricsQuery.error,
    isPending: lyricsQuery.isPending,
  });
  const refreshLyrics = useRefreshLyrics(track?.id ?? null);
  const showLyrics = lyricsEnabled && lyricsMode;
  const radio = useRadio(
    { type: 'track', id: track?.id ?? '' },
    track ? `${track.albumTitle} radio` : 'Radio',
    {
      onStarted: () => {
        setRadioEmpty(false);
        setRadioError(null);
      },
      onEmpty: () => {
        setRadioError(null);
        setRadioEmpty(true);
      },
      onError: (message) => {
        setRadioEmpty(false);
        setRadioError(message);
      },
    },
  );

  useEffect(() => {
    setRadioEmpty(false);
    setRadioError(null);
  }, [track?.id]);

  useEffect(() => {
    if (panel !== 'queue') setLyricsMode(false);
  }, [panel]);

  useOverlayFocus({
    active: panel === 'queue',
    containerRef: rootRef,
    onEscape: closePanel,
    restoreFocus: () =>
      document.querySelector<HTMLElement>('.player-dock .dock-info, .player-dock .dock-queue'),
  });

  // "Up next" walks the same order next()/trackEnded() follow: the shuffle permutation
  // when shuffle is on, rotated so the current slot is first, never the raw linear queue.
  const queueOrder = useMemo(
    () => queueDisplayOrder({ queue, index, shuffleOrder }),
    [queue, index, shuffleOrder],
  );

  const bars = useMemo(() => buildWave(track?.id ?? 'empty'), [track?.id]);
  const effectiveDuration = durationMs > 0 ? durationMs : (track?.durationMs ?? 0);
  const ratio = effectiveDuration > 0 ? Math.max(0, Math.min(1, currentMs / effectiveDuration)) : 0;

  if (panel !== 'queue') return null;

  if (!track) {
    return (
      <section
        className="now-playing open"
        aria-label="Now Playing"
        aria-modal="true"
        role="dialog"
        ref={rootRef}
        tabIndex={-1}
      >
        <div className="np-scrim" />
        <div className="np-inner">
          <div className="np-head">
            <button type="button" className="np-collapse" onClick={closePanel}>
              <ChevronDown className="ic" aria-hidden /> Collapse
            </button>
          </div>
          <ToastHost />
          <div className="np-empty">
            <Disc3 className="ic-xl" aria-hidden />
            <p className="t-title-md">Nothing queued</p>
            <button
              type="button"
              className="b b-glass"
              onClick={() => {
                closePanel();
                navigate('/tracks');
              }}
            >
              Browse tracks
            </button>
          </div>
        </div>
      </section>
    );
  }

  const coverSrc = trackCoverUrl(mediaBaseUrl, track);
  const artClass = `artwork-${artworkIndex(track.albumId)}`;
  const artistText = track.artists.map((artist) => artist.name).join(', ') || track.albumArtistName;

  const retryPlayback = (): void => {
    setError(null);
    const audio = typeof document === 'undefined' ? null : document.querySelector('audio');
    if (audio) audio.load();
    setPlaying(true);
  };

  const seekMs = (ms: number): void => {
    const target = Math.max(0, Math.min(effectiveDuration, ms));
    const audio = document.querySelector('audio');
    if (audio) audio.currentTime = target / 1000;
    seek(target);
  };

  const seekRatio = (value: number): void => {
    seekMs(Math.max(0, Math.min(1, value)) * effectiveDuration);
  };

  const onWaveClick = (event: React.MouseEvent<HTMLDivElement>): void => {
    const rect = event.currentTarget.getBoundingClientRect();
    if (rect.width <= 0) return;
    seekRatio((event.clientX - rect.left) / rect.width);
  };

  const onWaveKey = (event: KeyboardEvent<HTMLDivElement>): void => {
    const command = event.metaKey || event.ctrlKey;
    if (command && !event.altKey && !event.shiftKey) {
      if (event.key === 'ArrowLeft' || event.key === 'ArrowRight') {
        // Leave Ctrl/Cmd+Arrow to the shell: previous/next track, never a second seek.
        return;
      }
    }
    const step = (direction: 1 | -1): void => {
      if (event.shiftKey) seekMs(currentMs + direction * 30_000);
      else seekRatio(ratio + direction * 0.05);
    };
    if (event.key === 'ArrowRight') {
      event.preventDefault();
      event.stopPropagation();
      step(1);
    } else if (event.key === 'ArrowLeft') {
      event.preventDefault();
      event.stopPropagation();
      step(-1);
    } else if (event.key === 'Home') {
      event.preventDefault();
      event.stopPropagation();
      seekRatio(0);
    } else if (event.key === 'End') {
      event.preventDefault();
      event.stopPropagation();
      seekRatio(1);
    }
  };

  const goToAlbum = (): void => {
    closePanel();
    navigate(`/albums/${track.albumId}`);
  };
  const goToArtist = (): void => {
    closePanel();
    navigate(`/artists/${track.albumArtistId}`);
  };

  return (
    <section
      className="now-playing open"
      aria-label="Now Playing"
      aria-modal="true"
      role="dialog"
      ref={rootRef}
      tabIndex={-1}
    >
      <div
        className={`np-bg ${artClass}`}
        style={coverSrc ? { backgroundImage: `url("${coverSrc}")` } : undefined}
        aria-hidden
      />
      <div className="np-scrim" aria-hidden />
      <div className="np-inner">
        <div className="np-head">
          <button type="button" className="np-collapse" onClick={closePanel}>
            <ChevronDown className="ic" aria-hidden /> Collapse
          </button>
          <div className="np-origin">
            <Disc3 className="ic-xs" aria-hidden /> Playing from <b>{contextLabel || track.albumTitle}</b>
          </div>
          <div className="np-head-actions">
            <IconButton label="Track details" onClick={() => openTrack(track.id)}>
              <Ellipsis className="ic" aria-hidden />
            </IconButton>
          </div>
        </div>

        <ToastHost />

        <div className="np-body">
          <div className="np-visual">
            <Vinyl
              track={track}
              ratio={ratio}
              accent={accentToken(accentForSeed(track.albumId), '500')}
            />
            <div className="np-track-chip">
              <AudioLines className="ic-xs" aria-hidden />
              <span>
                {track.container.toUpperCase()} · {formatSampleRate(track.sampleRateHz)}
              </span>
              <b>{formatBitrate(track.bitrateKbps)}</b>
            </div>
          </div>

          <div className="np-panel">
            {showLyrics ? (
              <div className="np-lyrics-head">
                <div className="np-lyrics-id">
                  <TrackArtwork track={track} size="thumb" className="np-lyrics-art" />
                  <span className="np-lyrics-meta">
                    <span className="np-lyrics-title t-title-sm">{track.title}</span>
                    <span className="np-lyrics-artist t-body-sm">{artistText}</span>
                  </span>
                </div>
                <span className="np-lyrics-tools">
                  {lyrics?.source ? (
                    <span className="np-lyrics-source">
                      {lyrics.source === 'lrclib' ? 'LRCLIB' : 'lyrics.ovh'}
                    </span>
                  ) : null}
                  <IconButton
                    label="Refresh lyrics"
                    size="sm"
                    disabled={refreshLyrics.isPending}
                    onClick={() => refreshLyrics.mutate()}
                  >
                    <RefreshCw className="icon-sm" aria-hidden />
                  </IconButton>
                </span>
              </div>
            ) : (
              <>
                <div className="np-eyebrow">
                  <AudioLines className="ic-xs" aria-hidden /> Now playing
                </div>
                <h2>{track.title}</h2>
                <div className="np-sub">
                  <button type="button" className="np-link" onClick={goToArtist}>
                    <MicVocal className="ic-xs" aria-hidden /> <b>{artistText}</b>
                  </button>
                  <span className="dot" aria-hidden />
                  <button type="button" className="np-link" onClick={goToAlbum}>
                    {track.albumTitle}
                  </button>
                  {track.year ? (
                    <>
                      <span className="dot" aria-hidden />
                      <span>{track.year}</span>
                    </>
                  ) : null}
                </div>
                {lyricsEnabled ? (
                  <LyricsSubtitle
                    lines={lyrics && lyrics.synced ? lyrics.lines : null}
                    onOpen={() => setLyricsMode(true)}
                  />
                ) : null}
              </>
            )}

            {error ? (
              <ErrorBanner message="Could not play this file" onRetry={retryPlayback} />
            ) : null}

            {showLyrics ? (
              <NowPlayingLyrics
                lyrics={lyrics}
                status={lyricsState}
                onRefresh={() => refreshLyrics.mutate()}
              />
            ) : null}

            <div
              className="np-wave"
              role="slider"
              aria-label="Seek in Now Playing"
              aria-valuemin={0}
              aria-valuemax={100}
              aria-valuenow={Math.round(ratio * 100)}
              aria-valuetext={`${formatDuration(currentMs)} of ${formatDuration(effectiveDuration)}`}
              tabIndex={0}
              onClick={onWaveClick}
              onKeyDown={onWaveKey}
            >
              {bars.map((height, i) => (
                <i
                  key={i}
                  className={i < Math.round(ratio * bars.length) ? 'on' : undefined}
                  style={{ height: `${height}%` }}
                />
              ))}
            </div>
            <div className="np-times">
              <span>{formatDuration(currentMs)}</span>
              <span>{formatDuration(effectiveDuration)}</span>
            </div>

            <div className="np-controls">
              <IconButton
                label="Shuffle"
                className={shuffle ? 'on' : undefined}
                aria-pressed={shuffle}
                onClick={() => setShuffle(!shuffle)}
              >
                <Shuffle className="ic" aria-hidden />
              </IconButton>
              <IconButton label="Previous track" onClick={previous}>
                <SkipBack className="ic" aria-hidden />
              </IconButton>
              <button
                type="button"
                className="np-play"
                aria-label={isPlaying ? 'Pause' : 'Play'}
                onClick={toggle}
              >
                {isPlaying ? <Pause className="ic ic-fill" aria-hidden /> : <Play className="ic ic-fill" aria-hidden />}
              </button>
              <IconButton label="Next track" onClick={next}>
                <SkipForward className="ic" aria-hidden />
              </IconButton>
              <IconButton
                label={repeatMode === 'one' ? 'Repeat one' : repeatMode === 'all' ? 'Repeat all' : 'Repeat'}
                className={repeatMode !== 'off' ? 'on' : undefined}
                aria-pressed={repeatMode !== 'off'}
                onClick={cycleRepeat}
              >
                {repeatMode === 'one' ? (
                  <Repeat1 className="ic" aria-hidden />
                ) : (
                  <Repeat className="ic" aria-hidden />
                )}
              </IconButton>
            </div>

            <div className="np-secondary">
              <div className="np-vol">
                <Volume2 className="ic-sm" aria-hidden />
                <input
                  type="range"
                  min={0}
                  max={1}
                  step={0.01}
                  value={volume}
                  aria-label="Volume in Now Playing"
                  onChange={(event) => setVolume(Number(event.target.value))}
                />
              </div>
              <span className="np-dot-sep" aria-hidden />
              {radioEnabled ? (
                <button
                  type="button"
                  className="np-radio"
                  disabled={radio.isPending}
                  onClick={() => {
                    setRadioEmpty(false);
                    setRadioError(null);
                    radio.mutate();
                  }}
                >
                  <Radio className="ic-xs" aria-hidden />
                  {radio.isPending ? 'Starting…' : 'Start radio'}
                </button>
              ) : null}
              {lyricsEnabled ? (
                <button
                  type="button"
                  className="np-radio"
                  aria-pressed={showLyrics}
                  onClick={() => setLyricsMode((value) => !value)}
                >
                  <MicVocal className="ic-xs" aria-hidden /> Lyrics
                </button>
              ) : null}
              <button
                type="button"
                className="np-radio"
                onClick={() => openTrack(track.id)}
              >
                <Info className="ic-xs" aria-hidden /> Track details
              </button>
              <span className="np-hint">
                <Keyboard className="ic-xs" aria-hidden /> Space · Esc
              </span>
            </div>

            {radioEnabled && radioError ? (
              <ErrorBanner
                message={radioError}
                onRetry={() => {
                  setRadioEmpty(false);
                  setRadioError(null);
                  radio.mutate();
                }}
              />
            ) : null}
            {radioEnabled && radioEmpty ? (
              <p className="np-radio-empty t-body-sm" role="status">
                No similar tracks to start radio.
              </p>
            ) : null}

            {showLyrics ? null : (
            <section className="np-queue" aria-label="Queue">
              <div className="np-queue-head">
                <IconButton
                  label="Clear queue"
                  size="sm"
                  disabled={queue.length === 0}
                  onClick={() => {
                    const snapshot = snapshotQueue();
                    clearQueue();
                    showToast('Queue cleared', {
                      actionLabel: 'Undo',
                      action: () => restoreQueue(snapshot),
                      durationMs: 5_000,
                    });
                  }}
                >
                  <Trash2 className="icon-sm" aria-hidden />
                </IconButton>
                <span>Up next</span>
                <span>{queue.length} in queue</span>
              </div>
              <div className="np-queue-list">
                {queueOrder.map((queueIndex, position) => {
                  const item = queue[queueIndex];
                  if (!item) return null;
                  const current = queueIndex === index;
                  const playing = current && isPlaying;
                  const thumbnailLabel = playing ? `Pause ${item.title}` : `Play ${item.title}`;
                  const reason = reasons[item.id];
                  const playFromQueue = (): void => {
                    playQueue(queue, queueIndex, contextLabel || track.albumTitle, {
                      reasons: new Map(Object.entries(reasons)),
                    });
                  };
                  return (
                    <div
                      key={`${item.id}-${queueIndex}`}
                      className={`np-q-row${current ? ' is-current' : ''}`}
                      data-track-id={item.id}
                      data-queue-index={queueIndex}
                      data-display-position={position}
                      onKeyDown={(event) => {
                        if (!event.altKey) return;
                        if (event.key === 'ArrowUp') {
                          event.preventDefault();
                          event.stopPropagation();
                          if (position > 0) moveDisplayed(position, position - 1);
                        } else if (event.key === 'ArrowDown') {
                          event.preventDefault();
                          event.stopPropagation();
                          if (position < queueOrder.length - 1) {
                            moveDisplayed(position, position + 1);
                          }
                        }
                      }}
                    >
                      <div className="np-q-main">
                        {current ? (
                          <span className="eq" aria-hidden>
                            <i />
                            <i />
                            <i />
                            <i />
                          </span>
                        ) : (
                          <span className="np-q-index">{queueIndex + 1}</span>
                        )}
                        <div className="track-art np-q-art">
                          <TrackArtwork track={item} size="fill" />
                          <button
                            type="button"
                            className="track-play"
                            aria-label={thumbnailLabel}
                            onClick={(event) => {
                              event.stopPropagation();
                              if (event.detail > 1) return;
                              if (current) toggle();
                              else playFromQueue();
                            }}
                            onDoubleClick={(event) => {
                              event.stopPropagation();
                              playFromQueue();
                            }}
                          >
                            {playing ? (
                              <Pause className="icon-sm" aria-hidden />
                            ) : (
                              <Play className="icon-sm" aria-hidden />
                            )}
                          </button>
                        </div>
                        <button type="button" className="np-q-play" onClick={playFromQueue}>
                          <span className="qt">
                            <b>{item.title}</b>
                            <span>
                              {item.artists.map((artist) => artist.name).join(', ') ||
                                item.albumArtistName}
                              {reason ? ` · ${reasonLabel(reason)}` : ''}
                            </span>
                          </span>
                          <span className="dur t-numeric-sm">{formatDuration(item.durationMs)}</span>
                        </button>
                      </div>
                      <span className="np-q-actions">
                        <IconButton
                          label="Move up"
                          size="sm"
                          disabled={position === 0}
                          onClick={() => moveDisplayed(position, position - 1)}
                        >
                          <ChevronUp className="icon-sm" aria-hidden />
                        </IconButton>
                        <IconButton
                          label="Move down"
                          size="sm"
                          disabled={position === queueOrder.length - 1}
                          onClick={() => moveDisplayed(position, position + 1)}
                        >
                          <ChevronDown className="icon-sm" aria-hidden />
                        </IconButton>
                        <IconButton
                          label="Remove from queue"
                          size="sm"
                          onClick={() => {
                            const snapshot = snapshotQueue();
                            removeAt(queueIndex);
                            showToast('Removed from queue', {
                              actionLabel: 'Undo',
                              action: () => restoreQueue(snapshot),
                            });
                          }}
                        >
                          <X className="icon-sm" aria-hidden />
                        </IconButton>
                      </span>
                    </div>
                  );
                })}
              </div>
            </section>
            )}
          </div>
        </div>
      </div>
    </section>
  );
}
