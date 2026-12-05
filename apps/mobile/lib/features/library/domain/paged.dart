import 'package:material_ui/material_ui.dart';

/// One cursor page as the server returned it, plus the merge rule the client
/// applies when appending.
///
/// The server is authoritative: an item the server stops returning disappears on
/// the next fetch, and a duplicate id from an overlapping page replaces the
/// earlier copy instead of appearing twice (ADR-0007).
@immutable
final class Paged<T> {
  const Paged({required this.items, required this.nextCursor, this.total});

  const Paged.empty() : items = const [], nextCursor = null, total = null;

  final List<T> items;

  /// Opaque cursor for the next page; null on the last page.
  final String? nextCursor;

  /// Present only where the contract includes it (albums, artists).
  final int? total;

  bool get isEmpty => items.isEmpty;

  bool get hasMore => nextCursor != null;

  /// Appends a page, keeping the first occurrence of an id and the order the
  /// server sent.
  Paged<T> append(Paged<T> next, {required Object Function(T item) idOf}) {
    final merged = <Object, T>{for (final item in items) idOf(item): item};
    for (final item in next.items) {
      merged.putIfAbsent(idOf(item), () => item);
    }
    return Paged<T>(
      items: List<T>.unmodifiable(merged.values),
      nextCursor: next.nextCursor,
      total: next.total ?? total,
    );
  }
}
