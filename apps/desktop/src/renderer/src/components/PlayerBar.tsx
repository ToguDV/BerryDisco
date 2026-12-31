import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type PointerEvent,
  type ReactNode,
} from 'react';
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
  ChevronUp,
} from 'lucide-react';
import type { TelemetryEventInput } from '@berrydisco/contracts';
import { useMediaBaseUrl, useSessionState } from '../lib/session';
import { coverUrl, streamUrl } from '../lib/media';
import { formatDuration } from '../lib/format';
import { buildWave } from '../lib/waveform';
import { currentTrack, registerPlayerAudio, usePlayer } from '../store/player';
import { useUi } from '../store/ui';
import { Artwork } from './Artwork';
import { IconButton } from './ui';

function isAbortError(error: unknown): boolean {
  return (
    typeof error === 'object' &&
    error !== null &&
    'name' in error &&
    (error as { name?: unknown }).name === 'AbortError'
  );
}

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
  const toggleMute = usePlayer((state) => state.toggleMute);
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
  const [scrubbing, setScrubbing] = useState(false);
  const scrubbingRef = useRef(false);
  const scrubValueRef = useRef(0);
  const scrubChangedRef = useRef(false);

  const src = track ? streamUrl(mediaBaseUrl, track.id) : null;
  const effectiveDuration = durationMs > 0 ? durationMs : (track?.durationMs ?? 0);
  const bars = useMemo(() => buildWave(track?.id ?? 'empty', 56), [track?.id]);
  const ratio =
    effectiveDuration > 0 ? Math.max(0, Math.min(1, currentMs / effectiveDuration)) : 0;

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
      audio.dataset.trackId = '';
      audio.load();
      return;
    }
    if (audio.dataset.trackId !== track.id || !audio.getAttribute('src')) {
      audio.dataset.trackId = track.id;
      audio.src = src;
      audio.load();
    }
  }, [track, src]);

  useEffect(() => {
    const audio = audioRef.current;
    if (!audio || !src) return;
    if (isPlaying) {
      void audio.play().catch((playError: unknown) => {
        // Pausing or changing src deliberately interrupts play(); an AbortError is not a
        // damaged file and must not surface a playback failure or stop the new transport.
        if (isAbortError(playError)) return;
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

  // A track change mid-scrub ends the gesture and restores the output.
  useEffect(() => {
    if (!scrubbingRef.current) return;
    scrubbingRef.current = false;
    scrubChangedRef.current = false;
    setScrubbing(false);
    const audio = audioRef.current;
    if (audio) audio.muted = false;
  }, [track?.id]);

  useEffect(() => {
    registerPlayerAudio(audioRef.current);
    return () => registerPlayerAudio(null);
  }, []);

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
      ['previoustrack', () => usePlayer.getState().previous()],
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
        // Unsupported actions still leave the rest registered.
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

  // Dragging the seek control silences the stream until the pointer is released, so the
  // preview never leaks half-seeked audio; the final position is committed on release.
  const beginScrub = (event: PointerEvent<HTMLInputElement>): void => {
    if (event.pointerType === 'mouse' && event.button !== 0) return;
    scrubbingRef.current = true;
    scrubChangedRef.current = false;
    scrubValueRef.current = usePlayer.getState().currentMs;
    setScrubbing(true);
    const audio = audioRef.current;
    if (audio) audio.muted = true;
    try {
      event.currentTarget.setPointerCapture?.(event.pointerId);
    } catch {
      // Pointer capture is optional; window-level pointerup still ends the gesture.
    }
  };

  const endScrub = useCallback((): void => {
    if (!scrubbingRef.current) return;
    scrubbingRef.current = false;
    setScrubbing(false);
    const audio = audioRef.current;
    if (!audio) return;
    audio.muted = false;
    if (scrubChangedRef.current) {
      audio.currentTime = Math.max(0, scrubValueRef.current / 1000);
    }
  }, []);

  useEffect(() => {
    if (!scrubbing) return;
    const finish = (): void => endScrub();
    window.addEventListener('pointerup', finish);
    window.addEventListener('pointercancel', finish);
    return () => {
      window.removeEventListener('pointerup', finish);
      window.removeEventListener('pointercancel', finish);
    };
  }, [scrubbing, endScrub]);

  const onSeekChange = (value: number): void => {
    scrubValueRef.current = value;
    if (scrubbingRef.current) scrubChangedRef.current = true;
    seek(value);
    if (scrubbingRef.current) return;
    const audio = audioRef.current;
    if (audio) audio.currentTime = Math.max(0, value / 1000);
  };

  const retry = (): void => {
    const audio = audioRef.current;
    setError(null);
    if (!audio) return;
    audio.load();
    setPlaying(true);
  };

  const artistLine = track
    ? track.artists.map((artist) => artist.name).join(', ') || track.albumArtistName
    : '';

  return (
    <footer className="player-dock" role="region" aria-label="Player" data-playing={isPlaying ? 'true' : 'false'}>
      <audio
        ref={audioRef}
        className="player-audio"
        preload="metadata"
        onLoadedMetadata={() => {
          const audio = audioRef.current;
          if (!audio) return;
          const seconds = Number.isFinite(audio.duration) ? audio.duration : 0;
          setProgress(audio.currentTime * 1000, seconds > 0 ? seconds * 1000 : (track?.durationMs ?? 0));
          const pendingSeekMs = usePlayer.getState().pendingSeekMs;
          if (pendingSeekMs !== null) {
            usePlayer.getState().clearPendingSeek();
            audio.currentTime = pendingSeekMs / 1000;
            seek(pendingSeekMs);
          }
        }}
        onTimeUpdate={() => {
          const audio = audioRef.current;
          if (!audio || scrubbingRef.current) return;
          const seconds = Number.isFinite(audio.duration) ? audio.duration : 0;
          setProgress(audio.currentTime * 1000, seconds > 0 ? seconds * 1000 : effectiveDuration);
        }}
        onEnded={() => {
          flushSegment(true);
          const endedTrackId = track?.id ?? null;
          trackEnded();
          const audio = audioRef.current;
          const state = usePlayer.getState();
          // Only restart in place when playback should genuinely continue on this same track
          // (repeat-one, or repeat-all over a one-track queue). At the end of a queue with
          // repeat off, trackEnded() stopped the transport: replaying here would loop against
          // the repeat setting and trigger a false playback_failed when React pauses it.
          if (
            audio &&
            endedTrackId !== null &&
            state.isPlaying &&
            currentTrack(state)?.id === endedTrackId
          ) {
            audio.currentTime = 0;
            void audio.play().catch((playError: unknown) => {
              if (isAbortError(playError)) return;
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
        onPlay={() => {
          // A stale queued `play` event after a queue-end stop must not resurrect the
          // transport; starting playback always goes through the store first.
          if (usePlayer.getState().isPlaying) setPlaying(true);
        }}
      />

      <button
        type="button"
        className="dock-info"
        onClick={openQueue}
        aria-expanded={panel === 'queue'}
      >
        {track ? (
          <>
            <span className="dock-art">
              <Artwork
                title={track.title}
                seed={track.albumId}
                trackId={track.id}
                hasCover={track.hasCover}
                size="fill"
              />
              <span className="dock-expand" aria-hidden>
                <ChevronUp className="ic-sm" />
              </span>
            </span>
            <span className="dock-txt">
              <b className="player-title">{track.title}</b>
              <span className="player-sub">
                {artistLine}
                {contextLabel ? ` · ${contextLabel}` : ''}
              </span>
            </span>
          </>
        ) : (
          <>
            <span className="dock-art" aria-hidden>
              <span className="cover artwork-1" />
            </span>
            <span className="dock-txt">
              <b className="player-title dim">Nothing playing</b>
              <span className="player-sub">Pick a track to begin</span>
            </span>
          </>
        )}
        <span className="sr-only"> — Expand overlay</span>
      </button>

      <div className="dock-center">
        <div className="dock-controls">
          <button
            type="button"
            className={`icon-btn${shuffle ? ' on' : ''}`}
            aria-label="Shuffle"
            aria-pressed={shuffle}
            disabled={!track}
            onClick={() => setShuffle(!shuffle)}
          >
            <Shuffle className="ic" aria-hidden />
          </button>
          <button
            type="button"
            className="icon-btn"
            aria-label="Previous track"
            onClick={previous}
            disabled={!track}
          >
            <SkipBack className="ic" aria-hidden />
          </button>
          <button
            type="button"
            className="dock-play"
            aria-label={isPlaying ? 'Pause' : 'Play'}
            onClick={toggle}
            disabled={!track}
          >
            {isPlaying ? <Pause className="ic ic-fill" aria-hidden /> : <Play className="ic ic-fill" aria-hidden />}
          </button>
          <button
            type="button"
            className="icon-btn"
            aria-label="Next track"
            onClick={next}
            disabled={!track}
          >
            <SkipForward className="ic" aria-hidden />
          </button>
          <button
            type="button"
            className={`icon-btn${repeatMode !== 'off' ? ' on' : ''}`}
            aria-label={repeatMode === 'one' ? 'Repeat one' : repeatMode === 'all' ? 'Repeat all' : 'Repeat'}
            aria-pressed={repeatMode !== 'off'}
            disabled={!track}
            onClick={cycleRepeat}
          >
            {repeatMode === 'one' ? (
              <Repeat1 className="ic" aria-hidden />
            ) : (
              <Repeat className="ic" aria-hidden />
            )}
          </button>
        </div>

        {error ? (
          <div className="player-error" role="alert">
            <span>Could not play this file</span>
            <button type="button" className="player-retry" onClick={retry}>
              <RotateCcw className="ic-sm" aria-hidden />
              Retry
            </button>
          </div>
        ) : (
          <div className="dock-progress">
            <span className="dock-time t-numeric-md time">{formatDuration(currentMs)}</span>
            <div
              className="dock-seek"
              data-scrubbing={scrubbing ? 'true' : 'false'}
              style={{ ['--seek-ratio' as string]: ratio }}
            >
              <span className="dock-wave" aria-hidden>
                {bars.map((height, index) => (
                  <i
                    key={index}
                    className={index < Math.round(ratio * bars.length) ? 'on' : undefined}
                    style={{ height: `${height}%` }}
                  />
                ))}
              </span>
              <span className="dock-thumb" aria-hidden />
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
                onChange={(event) => onSeekChange(Number(event.target.value))}
                onPointerDown={beginScrub}
                onPointerUp={endScrub}
                onPointerCancel={endScrub}
                onLostPointerCapture={endScrub}
              />
            </div>
            <span className="dock-time t-numeric-md time">{formatDuration(effectiveDuration)}</span>
          </div>
        )}
      </div>

      <div className="dock-right">
        <IconButton
          label={volume === 0 ? 'Unmute' : 'Mute'}
          size="sm"
          onClick={toggleMute}
        >
          {volume === 0 ? <VolumeX className="ic" aria-hidden /> : <Volume2 className="ic" aria-hidden />}
        </IconButton>
        <div className="dock-vol">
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
        </div>
        <button
          type="button"
          className={`icon-btn dock-queue${panel === 'queue' ? ' is-active' : ''}`}
          aria-expanded={panel === 'queue'}
          onClick={openQueue}
        >
          <ListMusic className="ic" aria-hidden />
          <span className="sr-only">Queue</span>
          {queue.length > 0 ? <span className="qcount">{queue.length}</span> : null}
        </button>
      </div>
    </footer>
  );
}
