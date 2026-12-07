/**
 * The save path of the rules form, separated from the widgets so it can be proven without one.
 *
 * Order matters and is the point of AC-27: the name and every rule are checked against the
 * contract's closed vocabulary **before** the repository is called, so an invalid field/operator
 * pair cannot become a request the server would reject with `validation_failed`.
 */

import type { RuleGroup, RuleMatch } from '@/api/smartRule';
import { failureOf, type ApiFailure } from '@/core/errors/apiFailure';
import { t } from '@/i18n';

import type { PlaylistSummary } from '../domain/entities';
import { groupFromDrafts, type SmartRuleDraft } from '../domain/smartRules';
import type { PlaylistsRepository } from '../data/playlistsApiRepository';

export type SmartRulesSaveResult = {
  playlist: PlaylistSummary | null;
  /** One line for the form, never a server message. Null when the save went through. */
  error: string | null;
};

export type SmartRulesEditorDeps = {
  repository: PlaylistsRepository;
  /** A failure the form does not own — a 5xx, an unreachable server — goes to the one surface. */
  onFailure?: (failure: ApiFailure) => void;
  /** Called with the playlist id after a successful write, so the caches refresh. */
  onChanged?: (playlistId: string) => void;
};

export type SmartRulesSaveInput = {
  /** Null or absent when creating. */
  playlistId?: string | null;
  name?: string;
  match: RuleMatch;
  drafts: readonly SmartRuleDraft[];
};

export class SmartRulesEditor {
  constructor(private readonly deps: SmartRulesEditorDeps) {}

  async save({ playlistId, name, match, drafts }: SmartRulesSaveInput): Promise<SmartRulesSaveResult> {
    const trimmedName = (name ?? '').trim();
    if (!playlistId && trimmedName.length === 0) {
      return { playlist: null, error: t('playlists.rules.errorName') };
    }
    const built = groupFromDrafts(match, drafts);
    if (!built.group) {
      return { playlist: null, error: built.error ?? t('playlists.rules.errorInvalidRule') };
    }
    const group: RuleGroup = built.group;
    try {
      const playlist = playlistId
        ? await this.deps.repository.updateRules(playlistId, group)
        : await this.deps.repository.createSmart(trimmedName, group);
      this.deps.onChanged?.(playlist.id);
      return { playlist, error: null };
    } catch (error) {
      this.deps.onFailure?.(failureOf(error));
      return { playlist: null, error: null };
    }
  }
}
