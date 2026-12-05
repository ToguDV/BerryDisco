import 'package:material_ui/material_ui.dart';

/// What a piece of artwork belongs to.
///
/// The v1 contract exposes artwork per **track** only
/// (`GET /tracks/{trackId}/cover`, `docs/api/API.md` §8), and derives it from the
/// album so identical artwork is stored once. An album therefore has a cover, and
/// it is reached through one of its tracks; an artist has no artwork in v1 at all
/// (`Artist` carries no `hasCover`), so artist rows keep the monogram placeholder
/// instead of inventing a mapping the contract does not define.
enum CoverKind { track, album }

/// A cache key for cover art.
@immutable
final class CoverReference {
  const CoverReference.track(this.id) : kind = CoverKind.track;

  const CoverReference.album(this.id) : kind = CoverKind.album;

  final CoverKind kind;

  /// Server id. Never a path and never a local id (ADR-0007).
  final String id;

  @override
  bool operator ==(Object other) =>
      other is CoverReference && other.kind == kind && other.id == id;

  @override
  int get hashCode => Object.hash(kind, id);

  @override
  String toString() => '${kind.name}:$id';
}
