import { useCallback, useEffect, useRef, type ReactNode } from 'react';
import {
  ListMusic,
  Pause,
  Play,
  Repeat,
  Repeat1,
  RotateCcw,
  Shuffle,
  SkipBack,
  SkipForward,
  Volume2,
  VolumeX,
} from 'lucide-react';
import type { TelemetryEventInput } from '@berrydisco/contracts';
import { useMediaBaseUrl, useSessionState } from '../lib/session';
import { coverUrl, streamUrl } from '../lib/media';
import { formatDuration } from '../lib/format';
import { currentTrack, usePlayer } from '../store/player';
import { useUi } from '../store/ui';
import { Artwork } from './Artwork';
import { IconButton, cx } from './ui';

interface PlaySegment {
  eventId: string;
  startedAt: string;
  trackId: string;
  durationMs: number;
}

export function PlayerBar(): ReactNode {
  const audioRef = useRef<HTMLAudioElement>(null);
  const segment = useRef<PlaySegment | null>(null);
  const track = usePlayer(currentTrack);
  const queue = usePlayer((state) => state.queue);
  const isPlaying = usePlayer((state) => state.isPlaying);
  const currentMs = usePlayer((state) => state.currentMs);
  const durationMs = usePlayer((state) => state.durationMs);
  const volume = usePlayer((state) => state.volume);
  const contextLabel = usePlayer((state) => state.contextLabel);
  const error = usePlayer((state) => state.error);
  const toggle = usePlayer((state) => state.toggle);
  const setPlaying = usePlayer((state) => state.setPlaying);
  const next = usePlayer((state) => state.next);
  const previous = usePlayer((state) => state.previous);
  const seek = usePlayer((state) => state.seek);
  const setProgress = usePlayer((state) => state.setProgress);
  const setVolume = usePlayer((state) => state.setVolume);
  const setError = usePlayer((state) => state.setError);
  const repeatMode = usePlayer((state) => state.repeatMode);
  const shuffle = usePlayer((state) => state.shuffle);
  const cycleRepeat = usePlayer((state) => state.cycleRepeat);
  const setShuffle = usePlayer((state) => state.setShuffle);
  const trackEnded = usePlayer((state) => state.trackEnded);
  const openQueue = useUi((state) => state.openQueue);
  const panel = useUi((state) => state.panel);
  const mediaBaseUrl = useMediaBaseUrl();
  const session = useSessionState();
  const signedIn = session?.signedIn === true;

  const src = track ? streamUrl(mediaBaseUrl, track.id) : null;
  const effectiveDuration = durationMs > 0 ? durationMs : (track?.durationMs ?? 0);

  const enqueue = useCallback(
    (segmentValue: PlaySegment, completed: boolean, msPlayed: number) => {
      if (!signedIn) return;
      if (msPlayed < 1_000 && !completed) return;
      const event: TelemetryEventInput = {
        eventId: segmentValue.eventId,
        trackId: segmentValue.trackId,
        startedAt: segmentValue.startedAt,
        msPlayed: Math.max(0, Math.round(msPlayed)),
        completed: completed || (segmentValue.durationMs > 0 && msPlayed >= segmentValue.durationMs * 0.9),
        positionMs: Math.max(0, Math.round(msPlayed)),
      };
      window.berry.telemetry.enqueue(event);
    },
    [signedIn],
  );

  const flushSegment = useCallback(
    (completed: boolean) => {
      const audio = audioRef.current;
      const active = segment.current;
      if (!active || !audio) return;
      enqueue(active, completed, audio.currentTime * 1000);
      segment.current = null;
    },
    [enqueue],
  );

  useEffect(() => {
    if (!track) {
      flushSegment(false);
      return;
    }
    if (isPlaying) {
      if (!segment.current || segment.current.trackId !== track.id) {
        flushSegment(false);
        segment.current = {
          eventId: crypto.randomUUID(),
          startedAt: new Date().toISOString(),
          trackId: track.id,
          durationMs: track.durationMs,
        };
      }
    } else {
      flushSegment(false);
    }
  }, [isPlaying, track, flushSegment]);

  useEffect(() => {
    const audio = audioRef.current;
    if (!audio) return;
    if (!track || !src) {
      audio.pause();
      audio.removeAttribute('src');
      audio.load();
      return;
    }
    if (audio.dataset.trackId !== track.id) {
      audio.dataset.trackId = track.id;
      audio.src = src;
      audio.load();
    }
  }, [track, src]);

  useEffect(() => {
    const audio = audioRef.current;
    if (!audio || !src) return;
    if (isPlaying) {
      audio.play().catch(() => {
        setError('playback_failed');
        setPlaying(false);
      });
    } else {
      audio.pause();
    }
  }, [isPlaying, src, setError, setPlaying]);

  useEffect(() => {
    const audio = audioRef.current;
    if (audio) audio.volume = volume;
  }, [volume]);

  // OS media controls and hardware media keys. Guarded because the bridge is absent in
  // tests and older runtimes; every handler reads the store or the audio element at call
  // time, so registering once keeps it stable across tracks and unmount clears it.
  useEffect(() => {
    const mediaSession = typeof navigator === 'undefined' ? undefined : navigator.mediaSession;
    if (!mediaSession) return;
    const handlers: Array<[MediaSessionAction, MediaSessionActionHandler]> = [
      [
        'play',
        () => {
          const state = usePlayer.getState();
          if (currentTrack(state)) state.setPlaying(true);
        },
      ],
      ['pause', () => usePlayer.getState().setPlaying(false)],
      ['stop', () => usePlayer.getState().setPlaying(false)],
      [
        'previoustrack',
        () => {
          const audio = audioRef.current;
          const state = usePlayer.getState();
          if (audio && audio.currentTime > 3) {
            audio.currentTime = 0;
            state.seek(0);
            return;
          }
          state.previous();
        },
      ],
      ['nexttrack', () => usePlayer.getState().next()],
      [
        'seekto',
        (details) => {
          if (typeof details.seekTime !== 'number' || !Number.isFinite(details.seekTime)) return;
          const ms = Math.max(0, details.seekTime * 1000);
          usePlayer.getState().seek(ms);
          const audio = audioRef.current;
          if (audio) audio.currentTime = ms / 1000;
        },
      ],
    ];
    for (const [action, handler] of handlers) {
      try {
        mediaSession.setActionHandler(action, handler);
      } catch {
        // Chromium rejects actions it does not implement; the rest still register.
      }
    }
    return () => {
      for (const [action] of handlers) {
        try {
          mediaSession.setActionHandler(action, null);
        } catch {
          // Same unsupported-action guard as registration.
        }
      }
    };
  }, []);

  useEffect(() => {
    const mediaSession = typeof navigator === 'undefined' ? undefined : navigator.mediaSession;
    if (!mediaSession) return;
    if (!track) {
      mediaSession.metadata = null;
      return;
    }
    const artworkUrl = track.hasCover ? coverUrl(mediaBaseUrl, track.id) : null;
    const metadata: MediaMetadataInit = {
      title: track.title,
      artist: track.artists.map((artist) => artist.name).join(', ') || track.albumArtistName,
      album: track.albumTitle,
      artwork: artworkUrl ? [{ src: artworkUrl }] : [],
    };
    mediaSession.metadata =
      typeof MediaMetadata === 'undefined'
        ? (metadata as unknown as MediaMetadata)
        : new MediaMetadata(metadata);
    return () => {
      mediaSession.metadata = null;
    };
  }, [track, mediaBaseUrl]);

  useEffect(() => {
    const onVisibility = (): void => {
      if (document.visibilityState === 'hidden') void window.berry.telemetry.flush();
    };
    const onBeforeUnload = (): void => {
      flushSegment(false);
      void window.berry.telemetry.flush();
    };
    document.addEventListener('visibilitychange', onVisibility);
    window.addEventListener('beforeunload', onBeforeUnload);
    return () => {
      document.removeEventListener('visibilitychange', onVisibility);
      window.removeEventListener('beforeunload', onBeforeUnload);
    };
  }, [flushSegment]);

  const onSeek = (value: number): void => {
    const audio = audioRef.current;
    seek(value);
    if (audio) audio.currentTime = Math.max(0, value / 1000);
  };

  const onPrevious = (): void => {
    const audio = audioRef.current;
    if (audio && audio.currentTime > 3) {
      audio.currentTime = 0;
      seek(0);
      return;
    }
    previous();
  };

  const retry = (): void => {
    const audio = audioRef.current;
    setError(null);
    if (!audio) return;
    audio.load();
    setPlaying(true);
  };

  return (
    <footer className="player" role="region" aria-label="Player">
      <audio
        ref={audioRef}
        preload="metadata"
        onLoadedMetadata={() => {
          const audio = audioRef.current;
          if (!audio) return;
          const seconds = Number.isFinite(audio.duration) ? audio.duration : 0;
          setProgress(audio.currentTime * 1000, seconds > 0 ? seconds * 1000 : (track?.durationMs ?? 0));
          // Multi-device resume: apply the offered offsets once the stream can seek.
          const pendingSeekMs = usePlayer.getState().pendingSeekMs;
          if (pendingSeekMs !== null) {
            usePlayer.getState().clearPendingSeek();
            audio.currentTime = pendingSeekMs / 1000;
            seek(pendingSeekMs);
          }
        }}
        onTimeUpdate={() => {
          const audio = audioRef.current;
          if (!audio) return;
          const seconds = Number.isFinite(audio.duration) ? audio.duration : 0;
          setProgress(audio.currentTime * 1000, seconds > 0 ? seconds * 1000 : effectiveDuration);
        }}
        onEnded={() => {
          flushSegment(true);
          const endedTrackId = track?.id ?? null;
          trackEnded();
          // Repeat-one (and a one-track repeat-all wrap) lands on the same element: restart it
          // here, because the track-change effect above only reloads on an identity change.
          const audio = audioRef.current;
          const now = currentTrack(usePlayer.getState());
          if (audio && endedTrackId !== null && now?.id === endedTrackId) {
            audio.currentTime = 0;
            audio.play().catch(() => {
              setError('playback_failed');
              setPlaying(false);
            });
          }
        }}
        onError={() => {
          if (track) {
            setError('playback_failed');
            setPlaying(false);
          }
        }}
        onPlay={() => setPlaying(true)}
      />

      <div className="player-now">
        {track ? (
          <>
            <Artwork
              title={track.title}
              seed={track.albumId}
              trackId={track.id}
              hasCover={track.hasCover}
              size="row"
            />
            <div className="player-meta">
              <span className="player-title">{track.title}</span>
              <span className="player-sub">
                {track.artists.map((artist) => artist.name).join(', ') || track.albumArtistName}
                {contextLabel ? ` · ${contextLabel}` : ''}
              </span>
            </div>
          </>
        ) : (
          <div className="player-meta">
            <span className="player-title dim">Nothing playing</span>
          </div>
        )}
      </div>

      <div className="player-center">
        <div className="transport">
          <button
            type="button"
            className={cx('transport-btn', shuffle && 'is-active')}
            aria-label="Shuffle"
            aria-pressed={shuffle}
            disabled={!track}
            onClick={() => setShuffle(!shuffle)}
          >
            <Shuffle className="icon-sm" aria-hidden />
          </button>
          <button
            type="button"
            className="transport-btn"
            aria-label="Previous track"
            onClick={onPrevious}
            disabled={!track}
          >
            <SkipBack className="icon" aria-hidden />
          </button>
          <button
            type="button"
            className={cx('transport-btn', 'transport-play')}
            aria-label={isPlaying ? 'Pause' : 'Play'}
            onClick={toggle}
            disabled={!track}
          >
            {isPlaying ? <Pause className="icon" aria-hidden /> : <Play className="icon" aria-hidden />}
          </button>
          <button
            type="button"
            className="transport-btn"
            aria-label="Next track"
            onClick={next}
            disabled={!track}
          >
            <SkipForward className="icon" aria-hidden />
          </button>
          <button
            type="button"
            className={cx('transport-btn', repeatMode !== 'off' && 'is-active')}
            aria-label={repeatMode === 'one' ? 'Repeat one' : repeatMode === 'all' ? 'Repeat all' : 'Repeat'}
            aria-pressed={repeatMode !== 'off'}
            disabled={!track}
            onClick={cycleRepeat}
          >
            {repeatMode === 'one' ? (
              <Repeat1 className="icon-sm" aria-hidden />
            ) : (
              <Repeat className="icon-sm" aria-hidden />
            )}
          </button>
        </div>

        {error ? (
          <div className="player-error" role="alert">
            <span>Could not play this file</span>
            <button type="button" className="player-retry" onClick={retry}>
              <RotateCcw className="icon-sm" aria-hidden />
              Retry
            </button>
          </div>
        ) : (
          <div className="seek-row">
            <span className="t-numeric-md time">{formatDuration(currentMs)}</span>
            <input
              type="range"
              className="seek"
              min={0}
              max={Math.max(effectiveDuration, 1)}
              step={250}
              value={Math.min(currentMs, Math.max(effectiveDuration, 1))}
              aria-label="Seek"
              aria-valuetext={`${formatDuration(currentMs)} of ${formatDuration(effectiveDuration)}`}
              disabled={!track}
              onChange={(event) => onSeek(Number(event.target.value))}
            />
            <span className="t-numeric-md time">{formatDuration(effectiveDuration)}</span>
          </div>
        )}
      </div>

      <div className="player-right">
        <IconButton
          label={volume === 0 ? 'Unmute' : 'Mute'}
          size="sm"
          onClick={() => setVolume(volume === 0 ? 0.8 : 0)}
        >
          {volume === 0 ? <VolumeX className="icon" aria-hidden /> : <Volume2 className="icon" aria-hidden />}
        </IconButton>
        <input
          type="range"
          className="volume"
          min={0}
          max={1}
          step={0.01}
          value={volume}
          aria-label="Volume"
          onChange={(event) => setVolume(Number(event.target.value))}
        />
        <button
          type="button"
          className={cx('queue-btn', panel === 'queue' && 'is-active')}
          aria-expanded={panel === 'queue'}
          onClick={openQueue}
        >
          <ListMusic className="icon-sm" aria-hidden />
          <span>Queue</span>
          {queue.length > 0 ? <span className="t-numeric-md queue-count">{queue.length}</span> : null}
        </button>
      </div>
    </footer>
  );
}
