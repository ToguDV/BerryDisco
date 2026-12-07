import { serverFailure } from '@/core/errors/apiFailure';
import { api, tokenGate } from '@/core/services';
import { artistLine, type Track } from '@/features/library/domain/entities';
import type { StreamSource } from '../domain/audioEngine';

/**
 * The source the audio engine loads: the stream route plus the bearer header.
 *
 * If the access token is already gone, rotate once before handing the source over; a token that
 * expires *during* playback cannot be swapped without reloading the track, so the player's Retry
 * is the recovery path (ADR-0018).
 */
export async function streamSourceFor(track: Track): Promise<StreamSource> {
  let token = tokenGate.accessToken;
  if (!token && tokenGate.canRefresh) token = await tokenGate.rotate();
  if (!token) throw serverFailure(401, 'token_expired');
  return {
    uri: api.url(`/tracks/${track.id}/stream`),
    headers: { Authorization: `Bearer ${token}` },
    // The Android media session needs a title and an artist to keep playing in the background
    // (expo-audio 58, `setActiveForLockScreen`). No artwork: the cover route requires the bearer
    // header this object already holds for the stream, and the lock screen cannot send it.
    metadata: {
      title: track.title,
      artist: artistLine(track),
      albumTitle: track.albumTitle,
    },
  };
}
