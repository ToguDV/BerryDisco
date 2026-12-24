import { useMutation } from '@tanstack/react-query';
import type { RecommendationList } from '@berrydisco/contracts';
import { get } from '../lib/api';
import { errorMessage } from '../lib/errors';
import { radioPath, type RadioSeedType } from '../lib/recommendations';
import { usePlayer } from '../store/player';

export type RadioSeed = { type: RadioSeedType; id: string };

/**
 * Start radio from one seed (`GET /recommendations/radio`). The returned list becomes
 * the queue under `contextLabel` ("Radio" from a track, the album or artist name from
 * those pages) with each row's server reason attached. An empty list queues nothing and
 * reports through `onEmpty`, so every caller can say why nothing started.
 */
export function useRadio(
  seed: RadioSeed,
  contextLabel: string,
  options?: {
    onStarted?: () => void;
    onEmpty?: () => void;
    onError?: (message: string) => void;
  },
) {
  const playQueue = usePlayer((state) => state.playQueue);
  return useMutation({
    mutationFn: () => get<RecommendationList>(radioPath(seed.type, seed.id, 50)),
    onSuccess: (list) => {
      if (list.items.length === 0) {
        options?.onEmpty?.();
        return;
      }
      playQueue(list.items.map((item) => item.track), 0, contextLabel, {
        reasons: new Map(list.items.map((item) => [item.track.id, item.reason])),
      });
      options?.onStarted?.();
    },
    onError: (radioError) =>
      options?.onError?.(
        errorMessage(radioError instanceof Error ? radioError.message : null),
      ),
  });
}
