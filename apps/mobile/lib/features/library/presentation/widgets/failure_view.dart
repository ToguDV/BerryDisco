import 'package:material_ui/material_ui.dart';

import '../../../../core/errors/api_failure.dart';
import '../../../../design/tokens.g.dart';
import '../../../../design/widgets/berry_error_banner.dart';

/// Failure surface for a screen whose content could not be read.
///
/// One line from [ApiFailureCopy] plus a retry action when retrying is honest;
/// never a stack trace, never an error code in the message (DESIGN.md R1, §7).
class FailureView extends StatelessWidget {
  const FailureView({required this.error, this.onRetry, super.key});

  final Object error;
  final VoidCallback? onRetry;

  @override
  Widget build(BuildContext context) {
    final failure = failureOf(error);
    return Column(
      crossAxisAlignment: CrossAxisAlignment.stretch,
      children: [
        BerryErrorBanner(
          message: failure.message,
          onRetry: failure.retryable || onRetry != null ? onRetry : null,
        ),
        const Expanded(child: SizedBox.shrink()),
      ],
    );
  }
}

/// Footer of a paginated list: the append indicator, the append failure, or the
/// explicit path to the next page.
///
/// The explicit path exists because a scroll-only affordance is rejected
/// (DESIGN.md §10 anti-pattern 9).
class ListFooter extends StatelessWidget {
  const ListFooter({
    required this.loadingMore,
    required this.hasMore,
    required this.onLoadMore,
    this.failure,
    super.key,
  });

  final bool loadingMore;
  final bool hasMore;
  final VoidCallback onLoadMore;
  final ApiFailure? failure;

  @override
  Widget build(BuildContext context) {
    final failure = this.failure;
    if (failure != null) {
      return BerryErrorBanner(message: failure.message, onRetry: onLoadMore);
    }
    if (loadingMore) {
      return const SizedBox(
        height: BerryLayout.mobileRowHeight,
        child: Center(
          child: SizedBox(
            width: BerrySize.iconMd,
            height: BerrySize.iconMd,
            child: CircularProgressIndicator(strokeWidth: 2),
          ),
        ),
      );
    }
    if (!hasMore) return const SizedBox.shrink();
    return Padding(
      padding: const EdgeInsets.symmetric(vertical: BerrySpace.s2),
      child: Center(
        child: TextButton(
          onPressed: onLoadMore,
          child: const Text('Load more'),
        ),
      ),
    );
  }
}
