import 'package:flutter_riverpod/flutter_riverpod.dart';

import '../../../core/errors/api_failure.dart';
import '../../../core/errors/failure_surface.dart';
import '../data/playlists_api_repository.dart';
import '../domain/playlist_entities.dart';
import '../domain/playlists_repository.dart';
import '../domain/smart_rules.dart';
import 'playlists_providers.dart';

/// What a save produced: the playlist, a reason the form is still wrong, or
/// neither (the request failed and the failure surface has it).
final class SmartRulesSaveResult {
  const SmartRulesSaveResult({this.playlist, this.error});

  final PlaylistSummary? playlist;

  /// One line for the form, never a server message. Null when the save went
  /// through or when the failure belongs to the app-wide surface.
  final String? error;

  bool get saved => playlist != null;
}

/// The save path of the rules form, separated from the widgets so it can be
/// proven without one.
///
/// Order matters and is the point of `AC-27`: the name and every rule are checked
/// against the contract's closed vocabulary **before** the repository is called, so
/// an invalid field/operator pair cannot become a request the server would reject
/// with `validation_failed`.
final class SmartRulesEditor {
  SmartRulesEditor({
    required this.repository,
    required this.onFailure,
    required this.onChanged,
  });

  final PlaylistsRepository repository;

  /// Failures that the form does not own — a 5xx, an unreachable server — go to
  /// the one failure surface instead of growing a second error mechanism.
  final void Function(ApiFailure failure) onFailure;

  /// Called with the playlist id after a successful write, so the caches refresh.
  final void Function(String playlistId) onChanged;

  Future<SmartRulesSaveResult> save({
    String? playlistId,
    String? name,
    required RuleMatch match,
    required List<SmartRuleDraft> drafts,
  }) async {
    final trimmedName = (name ?? '').trim();
    if (playlistId == null && trimmedName.isEmpty) {
      return const SmartRulesSaveResult(error: 'Enter a name.');
    }
    final built = groupFromDrafts(match: match, drafts: drafts);
    final group = built.group;
    if (group == null) {
      return SmartRulesSaveResult(
        error: built.error ?? 'That rule is not valid.',
      );
    }
    try {
      final playlist = playlistId == null
          ? await repository.createSmart(name: trimmedName, rules: group)
          : await repository.updateRules(playlistId, group);
      onChanged(playlist.id);
      return SmartRulesSaveResult(playlist: playlist);
    } on ApiFailure catch (failure) {
      onFailure(failure);
      return const SmartRulesSaveResult();
    }
  }
}

final smartRulesEditorProvider = Provider<SmartRulesEditor>(
  (ref) => SmartRulesEditor(
    repository: ref.watch(playlistsRepositoryProvider),
    onFailure: (failure) =>
        ref.read(failureSurfaceProvider.notifier).show(failure),
    onChanged: (id) {
      ref.invalidate(playlistsProvider);
      ref.invalidate(playlistDetailProvider(id));
      ref.invalidate(playlistEntriesProvider(id));
    },
  ),
);
