import { failureOf } from '@/core/errors/apiFailure';

import { shouldQueueOffline, type PlaylistMutation } from '../domain/mutations';
import type { PlaylistsRepository } from './playlistsApiRepository';

/**
 * The queue port the offline wrapper needs. `MutationReplay` implements it, and a test can pass a
 * recorder instead of a socket.
 */
export type MutationQueuePort = {
  enqueue(operation: PlaylistMutation): Promise<void>;
};

/**
 * The playlist writes, with the M3 exception wired in: an edit that the server never saw is kept
 * in the durable queue instead of being thrown away.
 *
 * Only the operations that return no body are wrapped (`ARCHITECTURE.md` §9, `mutations.ts`): their
 * answer is a status, so queueing is indistinguishable from success to the caller. A rename returns
 * the updated playlist and the screen renders it, and a create has no server id yet, so both stay
 * online-only and keep the "server unreachable" state.
 *
 * The optimistic UI keeps its move: a reorder that queued returns as if it had applied, which is
 * what ADR-0007 asked for — the queue replays in order on the next connection, under one
 * `Idempotency-Key`, so a second attempt cannot apply the same reorder twice.
 */
export class OfflineFirstPlaylistsRepository implements PlaylistsRepository {
  constructor(
    private readonly inner: PlaylistsRepository,
    private readonly queue: MutationQueuePort,
  ) {}

  async reorder(id: string, itemIds: readonly string[]): Promise<void> {
    await this.maybeQueue({ type: 'replace_items', playlistId: id, itemIds: [...itemIds] }, () =>
      this.inner.reorder(id, itemIds),
    );
  }

  async removeItem(id: string, itemId: string): Promise<void> {
    await this.maybeQueue({ type: 'remove_item', playlistId: id, itemId }, () =>
      this.inner.removeItem(id, itemId),
    );
  }

  async addTracks(id: string, trackIds: readonly string[]): Promise<void> {
    await this.maybeQueue({ type: 'add_items', playlistId: id, trackIds: [...trackIds] }, () =>
      this.inner.addTracks(id, trackIds),
    );
  }

  async delete(id: string): Promise<void> {
    await this.maybeQueue({ type: 'delete_playlist', playlistId: id }, () => this.inner.delete(id));
  }

  // Reads and the two writes that return a body are the inner repository's, unchanged.
  playlists = () => this.inner.playlists();
  playlist = (id: string) => this.inner.playlist(id);
  entries = (id: string) => this.inner.entries(id);
  collections = () => this.inner.collections();
  collectionTracks = (id: string, cursor?: string | null) =>
    this.inner.collectionTracks(id, cursor);
  createManual = (name: string) => this.inner.createManual(name);
  createSmart = (name: string, group: Parameters<PlaylistsRepository['createSmart']>[1]) =>
    this.inner.createSmart(name, group);
  updateRules = (id: string, group: Parameters<PlaylistsRepository['updateRules']>[1]) =>
    this.inner.updateRules(id, group);
  rename = (id: string, name: string) => this.inner.rename(id, name);

  /**
   * Runs the write, and queues it when the failure says the server never saw it.
   *
   * Any other failure is re-thrown so the screen keeps its rollback and its banner: a rejected
   * edit (`422`, `409`) must not sit in a queue that would replay the same rejection forever.
   */
  private async maybeQueue(operation: PlaylistMutation, write: () => Promise<void>): Promise<void> {
    try {
      await write();
    } catch (error) {
      const failure = failureOf(error);
      if (!shouldQueueOffline(failure)) throw failure;
      await this.queue.enqueue(operation);
    }
  }
}
