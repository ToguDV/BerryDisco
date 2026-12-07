/**
 * Playlists and collections over the shared API client.
 *
 * The contract's shapes stay in this file and in `smartRule.ts`: nothing above `data/` imports
 * `@/api/schema.g`, so a contract change is a compile error here and nowhere else — the rule
 * `libraryApiRepository` already follows.
 *
 * Rules carried over from the Flutter client:
 *
 * 1. **The list endpoints are cursor lists.** `playlists()`, `entries()` and `collections()`
 *    follow `nextCursor` to the end, because each set is small (a playlist is capped at 200
 *    items) and the client needs the whole order: `PATCH /playlists/{id}/items` takes a full
 *    permutation, not a move.
 * 2. **Every write carries a fresh `Idempotency-Key`** (`API.md` §4.4). A replayed key returns
 *    the original response instead of a duplicate, so a retried tap cannot create two playlists
 *    or add a track twice.
 * 3. **A rule group is exactly one of `all` / `any`.** `ruleGroupToJson` writes one variant and
 *    `ruleGroupFromJson` refuses an object that carries neither; the form refuses to build an
 *    empty group before this layer is reached (AC-27).
 * 4. **The server owns item ids and counts.** No id is invented here, and a smart playlist's
 *    items are read-only (the contract answers 409; the screen never asks).
 */

import type { ApiClient } from '@/api/client';
import type { components } from '@/api/schema.g';
import { ruleGroupFromJson, ruleGroupToJson, type RuleGroup } from '@/api/smartRule';
import { apiConfig } from '@/core/config/apiConfig';
import { api } from '@/core/services';
import { uuidv7 } from '@/core/uuid';
import type { Track } from '@/features/library/domain/entities';
import { trackFromWire } from '@/features/library/data/wireMappers';
import type { Paged } from '@/features/library/domain/paged';

import type { CollectionSummary, PlaylistEntry, PlaylistSummary } from '../domain/entities';

export type PlaylistsRepository = {
  /** Every playlist, manual and smart, following the cursor to the end. */
  playlists(): Promise<PlaylistSummary[]>;
  playlist(id: string): Promise<PlaylistSummary>;
  /** Every entry of one playlist, in playlist order. */
  entries(id: string): Promise<PlaylistEntry[]>;
  collections(): Promise<CollectionSummary[]>;
  /** One page of a collection's evaluated tracks. */
  collectionTracks(id: string, cursor?: string | null): Promise<Paged<Track>>;
  createManual(name: string): Promise<PlaylistSummary>;
  createSmart(name: string, group: RuleGroup): Promise<PlaylistSummary>;
  updateRules(id: string, group: RuleGroup): Promise<PlaylistSummary>;
  rename(id: string, name: string): Promise<PlaylistSummary>;
  delete(id: string): Promise<void>;
  addTracks(id: string, trackIds: readonly string[]): Promise<void>;
  removeItem(id: string, itemId: string): Promise<void>;
  /** Sends the complete new order, as item ids. Never a partial move. */
  reorder(id: string, itemIds: readonly string[]): Promise<void>;
};

type WirePlaylist = components['schemas']['Playlist'];
type WirePlaylistPage = components['schemas']['Paginated_playlist'];
type WireItemPage = components['schemas']['Paginated_playlistItem'];
type WireItem = components['schemas']['PlaylistItem'];
type WireCollection = components['schemas']['Collection'];
type WireCollectionPage = components['schemas']['Paginated_collection'];
type WireTrackPage = components['schemas']['Paginated_track'];

export type PlaylistsRepositoryOptions = {
  /**
   * Source of `Idempotency-Key` values. Defaults to `uuidv7`; tests inject a counter so the
   * distinctness assertion reads as data rather than as a random draw.
   */
  newId?: () => string;
};

export class PlaylistsApiRepository implements PlaylistsRepository {
  private readonly newId: () => string;

  constructor(
    private readonly apiClient: ApiClient = api,
    options: PlaylistsRepositoryOptions = {},
  ) {
    this.newId = options.newId ?? (() => uuidv7());
  }

  async playlists(): Promise<PlaylistSummary[]> {
    const summaries: PlaylistSummary[] = [];
    let cursor: string | null = null;
    do {
      const page: WirePlaylistPage = await this.apiClient.request<WirePlaylistPage>('/playlists', {
        query: { limit: apiConfig.browsePageSize, cursor },
      });
      for (const wire of page.items ?? []) summaries.push(summaryFromWire(wire));
      cursor = page.nextCursor ?? null;
    } while (cursor !== null);
    return summaries;
  }

  async playlist(id: string): Promise<PlaylistSummary> {
    const wire = await this.apiClient.request<WirePlaylist>(`/playlists/${id}`);
    return summaryFromWire(wire);
  }

  async entries(id: string): Promise<PlaylistEntry[]> {
    const entries: PlaylistEntry[] = [];
    let cursor: string | null = null;
    do {
      const page: WireItemPage = await this.apiClient.request<WireItemPage>(`/playlists/${id}/items`, {
        query: { limit: apiConfig.tracksPageSize, cursor },
      });
      for (const wire of page.items ?? []) entries.push(entryFromWire(wire));
      cursor = page.nextCursor ?? null;
    } while (cursor !== null);
    return entries;
  }

  async collections(): Promise<CollectionSummary[]> {
    const summaries: CollectionSummary[] = [];
    let cursor: string | null = null;
    do {
      const page: WireCollectionPage = await this.apiClient.request<WireCollectionPage>('/collections', {
        query: { limit: apiConfig.browsePageSize, cursor },
      });
      for (const wire of page.items ?? []) summaries.push(collectionFromWire(wire));
      cursor = page.nextCursor ?? null;
    } while (cursor !== null);
    return summaries;
  }

  async collectionTracks(id: string, cursor: string | null = null): Promise<Paged<Track>> {
    const page = await this.apiClient.request<WireTrackPage>(`/collections/${id}/tracks`, {
      query: { limit: apiConfig.tracksPageSize, cursor },
    });
    return {
      items: (page.items ?? []).map(trackFromWire),
      nextCursor: page.nextCursor ?? null,
    };
  }

  async createManual(name: string): Promise<PlaylistSummary> {
    const wire = await this.apiClient.request<WirePlaylist>('/playlists', {
      method: 'POST',
      headers: this.idempotency(),
      body: { name, isSmart: false },
    });
    return summaryFromWire(wire);
  }

  async createSmart(name: string, group: RuleGroup): Promise<PlaylistSummary> {
    const wire = await this.apiClient.request<WirePlaylist>('/playlists', {
      method: 'POST',
      headers: this.idempotency(),
      body: { name, isSmart: true, rules: ruleGroupToJson(group) },
    });
    return summaryFromWire(wire);
  }

  async updateRules(id: string, group: RuleGroup): Promise<PlaylistSummary> {
    const wire = await this.apiClient.request<WirePlaylist>(`/playlists/${id}`, {
      method: 'PATCH',
      headers: this.idempotency(),
      body: { rules: ruleGroupToJson(group) },
    });
    return summaryFromWire(wire);
  }

  async rename(id: string, name: string): Promise<PlaylistSummary> {
    const wire = await this.apiClient.request<WirePlaylist>(`/playlists/${id}`, {
      method: 'PATCH',
      headers: this.idempotency(),
      body: { name },
    });
    return summaryFromWire(wire);
  }

  async delete(id: string): Promise<void> {
    await this.apiClient.request<void>(`/playlists/${id}`, {
      method: 'DELETE',
      headers: this.idempotency(),
    });
  }

  async addTracks(id: string, trackIds: readonly string[]): Promise<void> {
    await this.apiClient.request<components['schemas']['PlaylistItemMutation']>(
      `/playlists/${id}/items`,
      {
        method: 'POST',
        headers: this.idempotency(),
        body: { trackIds: [...trackIds] },
      },
    );
  }

  async removeItem(id: string, itemId: string): Promise<void> {
    await this.apiClient.request<void>(`/playlists/${id}/items/${itemId}`, {
      method: 'DELETE',
      headers: this.idempotency(),
    });
  }

  /**
   * `PATCH /playlists/{id}/items` with the whole order. The contract rejects a list that is not
   * a permutation of the current item ids, so this is the only reorder shape the server accepts.
   */
  async reorder(id: string, itemIds: readonly string[]): Promise<void> {
    await this.apiClient.request<components['schemas']['PlaylistItemMutation']>(
      `/playlists/${id}/items`,
      {
        method: 'PATCH',
        headers: this.idempotency(),
        body: { itemIds: [...itemIds] },
      },
    );
  }

  private idempotency(): Record<string, string> {
    return { 'Idempotency-Key': this.newId() };
  }
}

/**
 * Rules decode defensively: a group the client vocabulary cannot read is reported as `null`
 * rather than failing the whole list. `isSmart` is a separate field, so a playlist whose rules
 * did not decode still cannot be edited as if it had none — the screen keys editability on it.
 */
function rulesFromWire(rules: WirePlaylist['rules'] | WireCollection['rules']): RuleGroup | null {
  if (!rules) return null;
  try {
    return ruleGroupFromJson(rules);
  } catch {
    return null;
  }
}

export function summaryFromWire(playlist: WirePlaylist): PlaylistSummary {
  return {
    id: playlist.id,
    name: playlist.name,
    description: playlist.description ?? null,
    isSmart: playlist.isSmart,
    itemCount: playlist.itemCount ?? 0,
    durationMs: playlist.durationMs ?? 0,
    updatedAt: playlist.updatedAt,
    rules: rulesFromWire(playlist.rules),
  };
}

export function entryFromWire(item: WireItem): PlaylistEntry {
  return {
    itemId: item.id,
    trackId: item.trackId,
    position: item.position ?? 0,
    track: item.track ? trackFromWire(item.track) : null,
  };
}

export function collectionFromWire(collection: WireCollection): CollectionSummary {
  return {
    id: collection.id,
    slug: collection.slug ?? null,
    name: collection.name,
    trackCount: collection.trackCount ?? 0,
    isBuiltIn: collection.isBuiltIn,
    rules: rulesFromWire(collection.rules),
  };
}

/** The playlists data layer, wired to the app's single client. Screens accept it by prop. */
export const playlistsRepository: PlaylistsRepository = new PlaylistsApiRepository(api);
