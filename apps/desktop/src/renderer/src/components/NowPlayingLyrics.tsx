import { useEffect, useRef, useState, type ReactNode } from 'react';
import { MicVocal } from 'lucide-react';
import type { LyricsLine, TrackLyrics } from '@berrydisco/contracts';
import { useReducedMotion } from '../lib/afterglow';
import { activeLyricIndex, splitPlainLyrics, type LyricsStatus } from '../lib/lyrics';
import { usePlayer } from '../store/player';
import { ErrorBanner } from './ui';

/**
 * Tracks the active synced line. While playing it follows the `<audio>` element on
 * `requestAnimationFrame` — the store's `currentMs` only ticks on `timeupdate` (~4 Hz) — and
 * re-renders only when the active line changes; paused, it follows the store, whose `seek`
 * updates `currentMs` immediately. Under reduced motion the rAF loop is skipped and the store
 * drives the highlight (motion that *is* the information survives as a position update).
 */
function useActiveLyricIndex(lines: readonly LyricsLine[] | null): number {
  const currentMs = usePlayer((state) => state.currentMs);
  const isPlaying = usePlayer((state) => state.isPlaying);
  const reducedMotion = useReducedMotion();
  const [index, setIndex] = useState(-1);

  useEffect(() => {
    if (!lines) {
      setIndex(-1);
      return;
    }
    setIndex(activeLyricIndex(lines, currentMs));
  }, [lines, currentMs]);

  useEffect(() => {
    if (!lines || lines.length === 0 || !isPlaying || reducedMotion) return;
    if (typeof requestAnimationFrame !== 'function') return;
    let frame = 0;
    const tick = (): void => {
      const audio = typeof document === 'undefined' ? null : document.querySelector('audio');
      const position = audio ? audio.currentTime * 1000 : usePlayer.getState().currentMs;
      const next = activeLyricIndex(lines, position);
      setIndex((previous) => (previous === next ? previous : next));
      frame = requestAnimationFrame(tick);
    };
    frame = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(frame);
  }, [lines, isPlaying, reducedMotion]);

  return index;
}

export interface LyricsSubtitleProps {
  lines: readonly LyricsLine[] | null;
  onOpen: () => void;
}

/**
 * The one-line live subtitle under the track meta in Now Playing: the current synced line,
 * truncated by CSS. Renders nothing before the first line, between plain-only lyrics or when the
 * track has no synced lyrics. Clicking it opens the full lyrics view.
 */
export function LyricsSubtitle({ lines, onOpen }: LyricsSubtitleProps): ReactNode {
  const index = useActiveLyricIndex(lines);
  const line = lines && index >= 0 ? lines[index] : undefined;
  if (!line) return null;
  return (
    <button
      type="button"
      className="np-lyric-sub"
      aria-label={`Lyrics: ${line.text}`}
      onClick={onOpen}
    >
      {line.text}
    </button>
  );
}

export interface NowPlayingLyricsProps {
  lyrics: TrackLyrics | null;
  status: LyricsStatus;
  onRefresh: () => void;
}

/**
 * Full lyric view inside Now Playing (ADR-0032): large stacked lines, the active line bright with
 * an accent rule and auto-centred in the scroll area, the adjacent lines dimmed. Plain-only
 * answers render statically; instrumental and no-match tracks show their one-word state.
 */
export function NowPlayingLyrics({ lyrics, status, onRefresh }: NowPlayingLyricsProps): ReactNode {
  const reducedMotion = useReducedMotion();
  const lines = lyrics && lyrics.synced && lyrics.lines.length > 0 ? lyrics.lines : null;
  const activeIndex = useActiveLyricIndex(status === 'ready' ? lines : null);
  const scrollRef = useRef<HTMLDivElement>(null);
  const lineRefs = useRef<Array<HTMLParagraphElement | null>>([]);

  useEffect(() => {
    const container = scrollRef.current;
    if (!container || activeIndex < 0) return;
    const active = lineRefs.current[activeIndex];
    if (!active) return;
    const top = active.offsetTop - container.clientHeight / 2 + active.clientHeight / 2;
    if (typeof container.scrollTo === 'function') {
      container.scrollTo({ top: Math.max(0, top), behavior: reducedMotion ? 'auto' : 'smooth' });
    }
  }, [activeIndex, reducedMotion, lines]);

  if (status === 'disabled') return null;

  let body: ReactNode = null;
  if (status === 'loading' || status === 'pending') {
    body = (
      <p className="np-lyrics-state t-body-sm" role="status">
        Loading lyrics
      </p>
    );
  } else if (status === 'unavailable' || status === 'error') {
    body = <ErrorBanner message="Could not load lyrics" onRetry={onRefresh} />;
  } else if (status === 'none' || status === 'idle') {
    body = (
      <div className="np-lyrics-empty">
        <MicVocal className="ic-lg" aria-hidden />
        <p className="t-title-sm">No lyrics</p>
      </div>
    );
  } else if (lyrics && lines) {
    body = (
      <div
        className="np-lyrics-scroll"
        role="region"
        aria-label="Lyrics"
        tabIndex={0}
        ref={scrollRef}
      >
        {lines.map((line, index) => (
          <p
            key={`${line.timeMs}-${index}`}
            ref={(element) => {
              lineRefs.current[index] = element;
            }}
            className={
              index === activeIndex
                ? 'np-lyric-line is-active'
                : Math.abs(index - activeIndex) === 1
                  ? 'np-lyric-line is-near'
                  : 'np-lyric-line'
            }
            aria-current={index === activeIndex ? 'true' : undefined}
          >
            {line.text}
          </p>
        ))}
      </div>
    );
  } else if (lyrics) {
    const plainLines = splitPlainLyrics(lyrics.plain);
    if (lyrics.instrumental && plainLines.length === 0) {
      body = <p className="np-lyrics-state t-body-md">Instrumental</p>;
    } else if (plainLines.length === 0) {
      body = (
        <div className="np-lyrics-empty">
          <MicVocal className="ic-lg" aria-hidden />
          <p className="t-title-sm">No lyrics</p>
        </div>
      );
    } else {
      body = (
        <div
          className="np-lyrics-scroll np-lyrics-plain"
          role="region"
          aria-label="Lyrics"
          tabIndex={0}
          ref={scrollRef}
        >
          {plainLines.map((line, index) => (
            <p key={index} className="np-lyric-plain-line">
              {line}
            </p>
          ))}
        </div>
      );
    }
  }

  return <div className="np-lyrics">{body}</div>;
}
