import { useEffect, useMemo, useState, type ReactNode } from 'react';
import { useQuery } from '@tanstack/react-query';
import type { PlaybackResumeList, Track } from '@berrydisco/contracts';
import { get, queryString } from '../lib/api';
import { hasPlaybackResume } from '../lib/recommendations';
import { isResumableAt, pickResumeCandidate } from '../lib/resume';
import { useSessionState } from '../lib/session';
import { usePlayer } from '../store/player';
import { useUi } from '../store/ui';

/** Offers already made this session, keyed by the resume item itself: never offered twice. */
const settled = new Set<string>();

function offerKey(deviceId: string, trackId: string, startedAt: string): string {
  return `${deviceId}:${trackId}:${startedAt}`;
}

/**
 * The multi-device resume prompt: when the server advertises `playback.resume` and another
 * device stopped mid-track, offer that position once — as a persistent toast (`Resume
 * playback` + `Resume track`), never a modal, so it cannot block the first click of the
 * session and never appears while this device already has a queue. Accepting plays the track
 * and seeks through the player's pending-seek slot; dismissing the toast settles the offer
 * for the session. The pick itself is pure (`lib/resume.ts`); the track fetch only confirms
 * the position is still mid-track before the offer is made.
 */
export function ResumePrompt(): ReactNode {
  const session = useSessionState();
  const queueLength = usePlayer((state) => state.queue.length);
  const playQueue = usePlayer((state) => state.playQueue);
  const showToast = useUi((state) => state.showToast);
  const toast = useUi((state) => state.toast);
  const [offeredKey, setOfferedKey] = useState<string | null>(null);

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
    return settled.has(key) || offeredKey === key ? null : picked;
  }, [resumes.data, session?.deviceId, offeredKey]);

  const track = useQuery({
    queryKey: ['track', candidate?.trackId ?? 'none'],
    queryFn: () => get<Track>(`/tracks/${candidate?.trackId ?? ''}`),
    enabled: candidate !== null,
    staleTime: 60_000,
  });

  const readyTrack = track.data;
  const readyCandidate = candidate;
  useEffect(() => {
    if (!readyCandidate || !readyTrack) return;
    if (!isResumableAt(readyCandidate.positionMs, readyTrack.durationMs)) return;
    if (usePlayer.getState().queue.length > 0) return;
    // Not settled while another toast is showing: `toast` is a dependency below, so the
    // effect re-runs when that toast clears and the offer is still made once this session.
    if (toast) return;
    const key = offerKey(readyCandidate.deviceId, readyCandidate.trackId, readyCandidate.startedAt);
    settled.add(key);
    setOfferedKey(key);
    showToast('Resume playback', {
      persistent: true,
      actionLabel: 'Resume track',
      action: () => {
        const artists =
          readyTrack.artists.map((artist) => artist.name).join(', ') || readyTrack.albumArtistName;
        playQueue([readyTrack], 0, artists, { startMs: readyCandidate.positionMs });
      },
    });
  }, [readyCandidate, readyTrack, playQueue, showToast, toast]);

  return null;
}
