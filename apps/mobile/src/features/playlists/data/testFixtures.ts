/**
 * Fixtures and a fake repository for the playlist tests.
 *
 * Data, not assertions: one builder per entity with the contract's field names, and a repository
 * that counts what a screen asked for, so a test can prove that an invalid rule never became a
 * request (AC-27) and that a reorder sent one permutation (AC-28).
 */

import type { RuleGroup } from '@/api/smartRule';
import type { ApiFailure } from '@/core/errors/apiFailure';
import { makeTrack } from '@/features/library/data/testFixtures';
import type { Track } from '@/features/library/domain/entities';
import type { Paged } from '@/features/library/domain/paged';

import type { CollectionSummary, PlaylistEntry, PlaylistSummary } from '../domain/entities';
import type { PlaylistsRepository } from './playlistsApiRepository';

export function makePlaylistSummary(overrides: Partial<PlaylistSummary> = {}): PlaylistSummary {
  return {
    id: 'playlist-1',
    name: 'Late night',
    description: null,
    isSmart: false,
    itemCount: 4,
    durationMs: 240000,
    updatedAt: '2026-12-05T10:30:00Z',
    rules: null,
    ...overrides,
  };
}

export function makeEntry(suffix: string, position = 0): PlaylistEntry {
  return {
    itemId: `item-${suffix}`,
    trackId: `track-${suffix}`,
    position,
    track: makeTrack({
      id: `track-${suffix}`,
      title: `Track ${suffix}`,
      durationMs: 60000,
    }),
  };
}

export function makeCollection(overrides: Partial<CollectionSummary> = {}): CollectionSummary {
  return {
    id: 'collection-1',
    slug: 'recently-added',
    name: 'Recently added',
    trackCount: 41,
    isBuiltIn: true,
    rules: { match: 'all', rules: [{ field: 'addedAt', op: 'withinDays', value: 30 }] },
    ...overrides,
  };
}

export class FakePlaylistsRepository implements PlaylistsRepository {
  constructor(
    private playlistsFixture: PlaylistSummary[] = [makePlaylistSummary()],
    private entriesFixture: PlaylistEntry[] = [
      makeEntry('a', 0),
      makeEntry('b', 1),
      makeEntry('c', 2),
      makeEntry('d', 3),
    ],
  ) {}

  /** Every `reorder` payload, in order. */
  readonly reorderCalls: string[][] = [];
  /** Every `createSmart` payload, in order. */
  readonly createdSmart: RuleGroup[] = [];
  /** Every `updateRules` payload, in order. */
  readonly updatedRules: RuleGroup[] = [];
  readonly renameCalls: { id: string; name: string }[] = [];
  readonly addTracksCalls: { id: string; trackIds: string[] }[] = [];
  readonly deletedIds: string[] = [];

  reorderFailure: ApiFailure | null = null;
  removeFailure: ApiFailure | null = null;
  createFailure: ApiFailure | null = null;

  async playlists(): Promise<PlaylistSummary[]> {
    return this.playlistsFixture;
  }

  async playlist(id: string): Promise<PlaylistSummary> {
    const found = this.playlistsFixture.find((playlist) => playlist.id === id);
    if (!found) throw new Error(`No fixture for playlist ${id}`);
    return found;
  }

  async entries(): Promise<PlaylistEntry[]> {
    return this.entriesFixture;
  }

  async collections(): Promise<CollectionSummary[]> {
    return [makeCollection()];
  }

  async collectionTracks(id: string): Promise<Paged<Track>> {
    return { items: [makeTrack({ id: `collection-track-${id}` })], nextCursor: null };
  }

  async createManual(name: string): Promise<PlaylistSummary> {
    if (this.createFailure) throw this.createFailure;
    const created = makePlaylistSummary({ id: 'created', name, itemCount: 0, durationMs: 0 });
    this.playlistsFixture = [...this.playlistsFixture, created];
    return created;
  }

  async createSmart(name: string, group: RuleGroup): Promise<PlaylistSummary> {
    this.createdSmart.push(group);
    if (this.createFailure) throw this.createFailure;
    return makePlaylistSummary({
      id: 'smart-created',
      name,
      isSmart: true,
      itemCount: 7,
      durationMs: 0,
      rules: group,
    });
  }

  async updateRules(id: string, group: RuleGroup): Promise<PlaylistSummary> {
    this.updatedRules.push(group);
    return makePlaylistSummary({
      id,
      name: 'Late night',
      isSmart: true,
      itemCount: 3,
      durationMs: 0,
      rules: group,
    });
  }

  async rename(id: string, name: string): Promise<PlaylistSummary> {
    this.renameCalls.push({ id, name });
    return makePlaylistSummary({ id, name });
  }

  async delete(id: string): Promise<void> {
    this.deletedIds.push(id);
  }

  async addTracks(id: string, trackIds: readonly string[]): Promise<void> {
    this.addTracksCalls.push({ id, trackIds: [...trackIds] });
  }

  async removeItem(_id: string, itemId: string): Promise<void> {
    if (this.removeFailure) throw this.removeFailure;
    this.entriesFixture = this.entriesFixture.filter((entry) => entry.itemId !== itemId);
  }

  async reorder(_id: string, itemIds: readonly string[]): Promise<void> {
    this.reorderCalls.push([...itemIds]);
    if (this.reorderFailure) throw this.reorderFailure;
    const byId = new Map(this.entriesFixture.map((entry) => [entry.itemId, entry]));
    this.entriesFixture = itemIds.map((itemId, position) => {
      const entry = byId.get(itemId);
      if (!entry) throw new Error(`Unknown item ${itemId}`);
      return { ...entry, position };
    });
  }
}
