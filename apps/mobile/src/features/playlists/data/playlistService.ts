import { api } from '@/core/services';

import { MutationReplay } from './mutationReplay';
import { SqliteMutationQueue } from './sqliteMutationQueue';
import { PlaylistsApiRepository } from './playlistsApiRepository';
import { OfflineFirstPlaylistsRepository } from './offlineFirstPlaylistsRepository';

/**
 * The offline playlist queue as the app wires it: one durable queue in the app's database, one
 * replay service, and the repository every screen talks to.
 *
 * One instance of each (`services.ts` owns the pattern): two replay services would be two senders
 * for one batch, which is exactly the duplicate this feature exists to avoid, and the queue's
 * "one send at a time" guard only works inside one process.
 */
export const playlistMutationQueue = new SqliteMutationQueue();

export const mutationReplay = new MutationReplay({ queue: playlistMutationQueue, apiClient: api });

export const playlistsRepository = new OfflineFirstPlaylistsRepository(
  new PlaylistsApiRepository(api),
  mutationReplay,
);
