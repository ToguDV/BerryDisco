import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type CSSProperties,
  type KeyboardEvent,
  type PointerEvent,
  type ReactNode,
} from 'react';
import type { Track } from '@berrydisco/contracts';
import {
  clampRate,
  normalizeAngle,
  scratchRateForDelta,
  scratchRateLabel,
  SCRATCH_DEGREES_PER_PX,
  SCRATCH_MAX_RATE,
  SCRATCH_MIN_RATE,
} from '../lib/scratch';
import { Artwork } from './Artwork';

interface VinylProps {
  track: Track;
  /** Playback progress 0..1 drawn on the ring around the record. */
  ratio: number;
  /** Token reference for the artwork-derived glow. */
  accent: string;
}

interface ScratchDrag {
  pointerId: number;
  startY: number;
  lastY: number;
}

function getAudio(): HTMLAudioElement | null {
  return typeof document === 'undefined' ? null : document.querySelector('audio');
}

/**
 * The Now Playing record: a drawn vinyl with grooves, sheen and label, plus a momentary
 * turntable scratch. Dragging it vertically (or holding ↑/↓ when focused) bends the
 * playback rate like a hand on the platter; releasing returns the transport to 1×.
 */
export function Vinyl({ track, ratio, accent }: VinylProps): ReactNode {
  const [scratching, setScratching] = useState(false);
  const [rate, setRate] = useState(1);
  const [angle, setAngle] = useState(0);
  const drag = useRef<ScratchDrag | null>(null);
  const activeRef = useRef(false);
  const rateRef = useRef(1);
  const angleRef = useRef(0);

  const applyScratchAudio = useCallback((next: number) => {
    const audio = getAudio();
    if (!audio) return;
    audio.preservesPitch = false;
    audio.playbackRate = clampRate(next);
  }, []);

  const releaseAudio = useCallback(() => {
    const audio = getAudio();
    if (!audio) return;
    audio.playbackRate = 1;
    audio.preservesPitch = true;
  }, []);

  const updateRate = useCallback(
    (next: number) => {
      const clamped = clampRate(next);
      rateRef.current = clamped;
      setRate(clamped);
      applyScratchAudio(clamped);
    },
    [applyScratchAudio],
  );

  const endScratch = useCallback(() => {
    if (!activeRef.current) return;
    activeRef.current = false;
    drag.current = null;
    setScratching(false);
    rateRef.current = 1;
    setRate(1);
    releaseAudio();
  }, [releaseAudio]);

  const beginScratch = useCallback(() => {
    if (activeRef.current) return;
    activeRef.current = true;
    setScratching(true);
    applyScratchAudio(rateRef.current);
  }, [applyScratchAudio]);

  // A track change or an unmount mid-scratch must never leave the transport bent.
  useEffect(() => {
    activeRef.current = false;
    drag.current = null;
    rateRef.current = 1;
    angleRef.current = 0;
    setScratching(false);
    setRate(1);
    setAngle(0);
    releaseAudio();
  }, [track.id, releaseAudio]);

  useEffect(() => () => releaseAudio(), [releaseAudio]);

  const onPointerDown = (event: PointerEvent<HTMLDivElement>): void => {
    if (event.pointerType === 'mouse' && event.button !== 0) return;
    drag.current = { pointerId: event.pointerId, startY: event.clientY, lastY: event.clientY };
    try {
      event.currentTarget.setPointerCapture?.(event.pointerId);
    } catch {
      // Pointer capture is a nicety; the gesture still works when it is unavailable.
    }
    beginScratch();
  };

  const onPointerMove = (event: PointerEvent<HTMLDivElement>): void => {
    const active = drag.current;
    if (!active || active.pointerId !== event.pointerId) return;
    event.preventDefault();
    const deltaY = event.clientY - active.startY;
    const dy = event.clientY - active.lastY;
    active.lastY = event.clientY;
    angleRef.current = normalizeAngle(angleRef.current - dy * SCRATCH_DEGREES_PER_PX);
    setAngle(angleRef.current);
    updateRate(scratchRateForDelta(deltaY));
  };

  const onPointerEnd = (event: PointerEvent<HTMLDivElement>): void => {
    if (drag.current && drag.current.pointerId !== event.pointerId) return;
    endScratch();
  };

  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>): void => {
    if (event.altKey || event.ctrlKey || event.metaKey) return;
    if (event.key === 'ArrowUp' || event.key === 'ArrowDown') {
      event.preventDefault();
      event.stopPropagation();
      if (!activeRef.current) beginScratch();
      const step = event.shiftKey ? 0.2 : 0.05;
      const direction = event.key === 'ArrowUp' ? 1 : -1;
      angleRef.current = normalizeAngle(angleRef.current + direction * 9);
      setAngle(angleRef.current);
      updateRate(rateRef.current + direction * step);
      return;
    }
    if (event.key === 'Escape' && activeRef.current) {
      event.preventDefault();
      event.stopPropagation();
      endScratch();
    }
  };

  const onKeyUp = (event: KeyboardEvent<HTMLDivElement>): void => {
    if (event.key === 'ArrowUp' || event.key === 'ArrowDown') endScratch();
  };

  const spinFraction = normalizeAngle(angle) / 360;
  const discStyle = {
    '--spin-offset': spinFraction.toFixed(4),
    ...(scratching ? { '--vinyl-scratch-angle': `${angle.toFixed(2)}deg` } : null),
  } as CSSProperties;

  return (
    <div className="vinyl-wrap">
      <div
        className="vinyl-glow"
        style={{ ['--np-1' as string]: accent }}
        aria-hidden
      />
      <svg className="vinyl-ring" viewBox="0 0 400 400" aria-hidden>
        <circle className="vr-bg" cx="200" cy="200" r="196" />
        <circle
          className="vr-fg"
          cx="200"
          cy="200"
          r="196"
          pathLength={100}
          strokeDasharray="100"
          strokeDashoffset={100 - ratio * 100}
        />
      </svg>
      <div
        className={`vinyl${scratching ? ' is-scratching' : ''}`}
        style={discStyle}
        role="slider"
        aria-label="Scratch record"
        aria-orientation="vertical"
        aria-valuemin={SCRATCH_MIN_RATE}
        aria-valuemax={SCRATCH_MAX_RATE}
        aria-valuenow={Number(rate.toFixed(2))}
        aria-valuetext={scratchRateLabel(rate)}
        data-scratching={scratching ? 'true' : 'false'}
        tabIndex={0}
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={onPointerEnd}
        onPointerCancel={onPointerEnd}
        onLostPointerCapture={onPointerEnd}
        onKeyDown={onKeyDown}
        onKeyUp={onKeyUp}
        onBlur={endScratch}
      >
        <Artwork
          title={track.title}
          seed={track.albumId}
          trackId={track.id}
          hasCover={track.hasCover}
          size="fill"
          className="vinyl-art"
        />
        <div className="vinyl-spindle" aria-hidden />
      </div>
    </div>
  );
}
