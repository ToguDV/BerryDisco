import type { RuleGroup } from '@/api/smartRule';
import type { Track } from '@/features/library/domain/entities';

/** A playlist or a smart collection, as the list screens show it. */
export type PlaylistSummary = {
  id: string;
  name: string;
  description: string | null;
  isSmart: boolean;
  itemCount: number;
  durationMs: number;
  /** ISO-8601 UTC instant. */
  updatedAt: string;
  rules: RuleGroup | null;
};

/** One ordered entry. `track` is null when the server references a missing track. */
export type PlaylistEntry = {
  itemId: string;
  trackId: string;
  position: number;
  track: Track | null;
};

/** A seeded collection (`/collections`): read-only rules, no ordered items. */
export type CollectionSummary = {
  id: string;
  slug: string | null;
  name: string;
  trackCount: number;
  isBuiltIn: boolean;
  rules: RuleGroup | null;
};
