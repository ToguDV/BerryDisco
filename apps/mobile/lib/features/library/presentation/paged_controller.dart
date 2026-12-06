import 'package:flutter_riverpod/flutter_riverpod.dart';

import '../../../core/errors/api_failure.dart';
import '../domain/browse_list.dart';
import '../domain/paged.dart';

/// The browse state machine shared by every cursor-paginated list.
///
/// Three invariants:
/// * the first page is the provider's `AsyncValue`, so "loading", "error" and
///   "empty" are the provider's own states and not a widget's boolean;
/// * a further page appends without dropping what is on screen, and merges by id
///   so an overlapping page cannot duplicate a row;
/// * a failed append keeps the loaded rows and records the failure, because a
///   media library is used offline-ish and losing the list is worse than a
///   retryable banner (DESIGN.md P3).
abstract class PagedController<T> extends AsyncNotifier<BrowseList<T>> {
  @override
  Future<BrowseList<T>> build() async =>
      BrowseList<T>(page: await fetchFirst());

  /// First page for this controller's query.
  Future<Paged<T>> fetchFirst();

  /// Page after [cursor].
  Future<Paged<T>> fetchNext(String cursor);

  /// Server id of an item, for the merge.
  Object idOf(T item);

  /// Fetches the next page. Safe to call repeatedly: scroll notifications fire
  /// far more often than a page takes to arrive.
  Future<void> loadMore() async {
    final current = state.value;
    if (current == null || current.loadingMore || !current.hasMore) return;
    final cursor = current.page.nextCursor;
    if (cursor == null) return;
    state = AsyncValue<BrowseList<T>>.data(
      current.copyWith(loadingMore: true, clearLoadMoreFailure: true),
    );
    try {
      final next = await fetchNext(cursor);
      if (!ref.mounted) return;
      state = AsyncValue<BrowseList<T>>.data(
        BrowseList<T>(page: current.page.append(next, idOf: idOf)),
      );
    } on ApiFailure catch (failure) {
      if (!ref.mounted) return;
      state = AsyncValue<BrowseList<T>>.data(
        current.copyWith(loadingMore: false, loadMoreFailure: failure),
      );
    }
  }

  /// Discards the cached pages and fetches the first page again. Used by
  /// pull-to-refresh and by the retry action.
  Future<void> refresh() async {
    ref.invalidateSelf();
    await future;
  }
}
