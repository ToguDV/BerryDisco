import { useMemo, useState, type ReactNode } from 'react';
import { useQuery } from '@tanstack/react-query';
import type { PlaybackResumeList, Track } from '@berrydisco/contracts';
import { get, queryString } from '../lib/api';
import { formatDuration } from '../lib/format';
import { hasPlaybackResume } from '../lib/recommendations';
import { isResumableAt, pickResumeCandidate } from '../lib/resume';
import { useSessionState } from '../lib/session';
import { usePlayer } from '../store/player';
import { ConfirmDialog } from './ui';

/** Offers already declined (or accepted) this session, keyed by the resume item itself. */
const settled = new Set<string>();

function offerKey(deviceId: string, trackId: string, startedAt: string): string {
  return `${deviceId}:${trackId}:${startedAt}`;
}

/**
 * The multi-device resume prompt: when the server advertises `playback.resume` and another
 * device stopped mid-track, offer that position once — as a data-only dialog (title, track,
 * offset) — and never while this device already has a queue playing. Accepting plays the
 * track and seeks through the player's pending-seek slot; declining settles the offer for
 * the session so it cannot reappear on the next render.
 */
export function ResumePrompt(): ReactNode {
  const session = useSessionState();
  const queueLength = usePlayer((state) => state.queue.length);
  const playQueue = usePlayer((state) => state.playQueue);
  const [dismissedKey, setDismissedKey] = useState<string | null>(null);

  const capable = session?.signedIn === true && hasPlaybackResume(session.serverInfo ?? undefined);
  const resumes = useQuery({
    queryKey: ['playback-resume'],
    queryFn: () => get<PlaybackResumeList>(`/server/playback${queryString({ limit: 20 })}`),
    enabled: capable && queueLength === 0,
    staleTime: 60_000,
  });

  const candidate = useMemo(() => {
    if (!resumes.data) return null;
    const picked = pickResumeCandidate(resumes.data.items, session?.deviceId);
    if (!picked) return null;
    const key = offerKey(picked.deviceId, picked.trackId, picked.startedAt);
    return settled.has(key) || dismissedKey === key ? null : picked;
  }, [resumes.data, session?.deviceId, dismissedKey]);

  const track = useQuery({
    queryKey: ['track', candidate?.trackId ?? 'none'],
    queryFn: () => get<Track>(`/tracks/${candidate?.trackId ?? ''}`),
    enabled: candidate !== null && isResumableAt(candidate.positionMs, Number.MAX_SAFE_INTEGER),
    staleTime: 60_000,
  });

  if (!candidate || !track.data || !isResumableAt(candidate.positionMs, track.data.durationMs)) {
    return null;
  }

  const key = offerKey(candidate.deviceId, candidate.trackId, candidate.startedAt);
  const artists = track.data.artists.map((artist) => artist.name).join(', ') || track.data.albumArtistName;
  const body = `${track.data.title} · ${artists} · ${formatDuration(candidate.positionMs)} / ${formatDuration(track.data.durationMs)}`;

  const settle = (): void => {
    settled.add(key);
    setDismissedKey(key);
  };

  return (
    <ConfirmDialog
      title="Resume playback"
      body={body}
      confirmLabel="Resume track"
      onClose={settle}
      onConfirm={() => {
        settle();
        playQueue([track.data], 0, artists, { startMs: candidate.positionMs });
      }}
    />
  );
}
