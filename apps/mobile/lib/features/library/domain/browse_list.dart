import 'package:material_ui/material_ui.dart';

import '../../../core/errors/api_failure.dart';
import 'paged.dart';

/// A scrollable list as the client caches it: the pages fetched so far, whether
/// a further page is in flight, and the failure of the last append.
///
/// This is the Riverpod equivalent of a TanStack `useInfiniteQuery` result: the
/// cache lives as long as the provider (the whole session), pull-to-refresh
/// revalidates it, and a sign-out discards it. There is no background
/// revalidation, so a cached page is served without a request.
@immutable
final class BrowseList<T> {
  const BrowseList({
    required this.page,
    this.loadingMore = false,
    this.loadMoreFailure,
  });

  final Paged<T> page;

  /// A next page is being fetched; drives the footer indicator.
  final bool loadingMore;

  /// Failure of the last `loadMore`, shown above the list without discarding it.
  final ApiFailure? loadMoreFailure;

  List<T> get items => page.items;

  bool get isEmpty => page.isEmpty;

  bool get hasMore => page.hasMore;

  int? get total => page.total;

  BrowseList<T> copyWith({
    Paged<T>? page,
    bool? loadingMore,
    ApiFailure? loadMoreFailure,
    bool clearLoadMoreFailure = false,
  }) => BrowseList<T>(
    page: page ?? this.page,
    loadingMore: loadingMore ?? this.loadingMore,
    loadMoreFailure: clearLoadMoreFailure
        ? null
        : (loadMoreFailure ?? this.loadMoreFailure),
  );
}
