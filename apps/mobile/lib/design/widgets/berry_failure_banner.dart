import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:material_ui/material_ui.dart';

import '../../core/errors/api_failure.dart';
import '../../core/errors/failure_surface.dart';
import 'berry_error_banner.dart';

/// The one place a failure that no screen owns is drawn: above the current route,
/// inside the app shell, with the copy from `ApiFailureCopy` and at most one
/// action (`design/DESIGN.md` §7).
///
/// It is a banner and not a snackbar on purpose: a snackbar disappears, and an
/// error that disappears is an error the user never read (`DESIGN.md` §10
/// anti-pattern 6).
class BerryFailureBanner extends ConsumerWidget {
  const BerryFailureBanner({this.onRetry, super.key});

  /// Offered only when the failure's own [ApiFailure.retryable] says a retry can
  /// fix it. Null hides the action.
  final Future<void> Function()? onRetry;

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final failure = ref.watch(failureSurfaceProvider);
    if (failure == null) return const SizedBox.shrink();
    final retry = onRetry;
    return BerryErrorBanner(
      message: failure.message,
      onRetry: failure.retryable && retry != null
          ? () {
              ref.read(failureSurfaceProvider.notifier).dismiss();
              retry();
            }
          : null,
    );
  }
}
