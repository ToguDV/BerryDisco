import 'package:material_ui/material_ui.dart';

import '../../../core/json/smart_rule.dart';
import '../../library/domain/entities.dart';

/// Whether the rules of a group are ANDed or ORed.
///
/// `components.schemas.SmartRules` is a `oneOf` of `{all: [...]}` and
/// `{any: [...]}`: exactly one group per playlist, no nesting in v1. That is the
/// whole tree, so this enum is the whole grammar.
enum RuleMatch {
  all('Match all'),
  any('Match any');

  const RuleMatch(this.label);

  final String label;
}

/// A rule tree: one match mode plus an ordered, non-empty list of rules.
@immutable
final class RuleGroup {
  const RuleGroup({
    this.match = RuleMatch.all,
    this.rules = const <SmartRule>[],
  });

  final RuleMatch match;
  final List<SmartRule> rules;

  bool get isEmpty => rules.isEmpty;

  RuleGroup copyWith({RuleMatch? match, List<SmartRule>? rules}) =>
      RuleGroup(match: match ?? this.match, rules: rules ?? this.rules);

  @override
  bool operator ==(Object other) =>
      other is RuleGroup &&
      other.match == match &&
      other.rules.length == rules.length &&
      Iterable<int>.generate(rules.length).every(
        (index) =>
            other.rules[index].field == rules[index].field &&
            other.rules[index].op == rules[index].op &&
            other.rules[index].value.toJson().toString() ==
                rules[index].value.toJson().toString(),
      );

  @override
  int get hashCode => Object.hash(match, rules.length);
}

/// A manual or smart playlist, as the list endpoint returns it.
///
/// `itemCount` is the server's count. For a smart playlist it is the evaluated
/// result of the rules, which is why it is the number the rules screen shows: the
/// v1 contract has no dry-run route (`docs/api/API.md` §10, §13).
@immutable
final class PlaylistSummary {
  const PlaylistSummary({
    required this.id,
    required this.name,
    required this.isSmart,
    required this.itemCount,
    required this.durationMs,
    required this.updatedAt,
    this.rules,
    this.description,
  });

  final String id;
  final String name;
  final String? description;
  final bool isSmart;
  final int itemCount;
  final int durationMs;
  final DateTime updatedAt;

  /// Null for a manual playlist.
  final RuleGroup? rules;

  @override
  bool operator ==(Object other) =>
      other is PlaylistSummary &&
      other.id == id &&
      other.name == name &&
      other.isSmart == isSmart &&
      other.itemCount == itemCount &&
      other.rules == rules;

  @override
  int get hashCode => Object.hash(id, name, isSmart, itemCount, rules);
}

/// One position in a playlist, with the track hydrated by the listing.
@immutable
final class PlaylistEntry {
  const PlaylistEntry({
    required this.itemId,
    required this.trackId,
    required this.position,
    required this.track,
  });

  /// Playlist item id; reorder and delete use this, never the track id.
  final String itemId;
  final String trackId;
  final int position;

  /// Null when the server no longer hydrates the track (deleted track).
  final Track? track;

  PlaylistEntry copyWith({int? position}) => PlaylistEntry(
    itemId: itemId,
    trackId: trackId,
    position: position ?? this.position,
    track: track,
  );

  @override
  bool operator ==(Object other) =>
      other is PlaylistEntry && other.itemId == itemId;

  @override
  int get hashCode => itemId.hashCode;
}

/// A server-seeded or user smart collection.
///
/// Read-only in this client: v1 exposes no collection mutation route, and the
/// seeded ones are edited only through their rules in a later milestone
/// (`components.schemas.Collection`).
@immutable
final class CollectionSummary {
  const CollectionSummary({
    required this.id,
    required this.name,
    required this.trackCount,
    required this.isBuiltIn,
    required this.rules,
    this.slug,
  });

  final String id;
  final String? slug;
  final String name;
  final int trackCount;
  final bool isBuiltIn;
  final RuleGroup rules;

  @override
  bool operator ==(Object other) =>
      other is CollectionSummary && other.id == id;

  @override
  int get hashCode => id.hashCode;
}
