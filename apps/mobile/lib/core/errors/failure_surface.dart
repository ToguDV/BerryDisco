import 'package:flutter_riverpod/flutter_riverpod.dart';

import 'api_failure.dart';

/// The one mechanism every failure in this app is surfaced through.
///
/// A screen that *is* the failure (a list that could not load) keeps its own
/// inline state; anything that happens outside a screen — an upload dying in the
/// queue, a cover fetch, a retry that keeps failing — lands here and is rendered
/// once, above the current route, by `BerryFailureBanner`. Two mechanisms is how
/// a client ends up with an error nobody sees.
///
/// State is at most one failure, because `design/DESIGN.md` §7 allows one line.
final class FailureSurface extends Notifier<ApiFailure?> {
  @override
  ApiFailure? build() => null;

  /// Shows [failure], replacing whatever is on screen. The same failure twice in
  /// a row is not re-announced: an upload retrying every second must not repaint
  /// the banner every second.
  void show(ApiFailure failure) {
    final current = state;
    if (current != null &&
        current.runtimeType == failure.runtimeType &&
        current.message == failure.message) {
      return;
    }
    state = failure;
  }

  /// Removes the banner. Called when the thing that failed subsequently succeeded
  /// and by the banner's retry action once it has been handed over.
  void dismiss() {
    if (state == null) return;
    state = null;
  }
}

final failureSurfaceProvider = NotifierProvider<FailureSurface, ApiFailure?>(
  FailureSurface.new,
);
