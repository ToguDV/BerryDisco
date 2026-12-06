import 'package:material_ui/material_ui.dart';

import '../tokens.g.dart';

/// Persistent, one-line failure with a retry action (DESIGN.md §7, anti-pattern
/// 6: no disappearing errors).
///
/// The line comes from `ApiFailureCopy`, never from a screen, and the technical
/// code stays out of the message.
class BerryErrorBanner extends StatelessWidget {
  const BerryErrorBanner({required this.message, this.onRetry, super.key});

  final String message;

  /// Null when retrying would only repeat a deterministic failure.
  final VoidCallback? onRetry;

  @override
  Widget build(BuildContext context) {
    return Container(
      width: double.infinity,
      padding: const EdgeInsets.symmetric(
        horizontal: BerrySpace.s4,
        vertical: BerrySpace.s3,
      ),
      decoration: const BoxDecoration(
        color: BerryColor.surfaceRaised,
        border: Border(
          bottom: BorderSide(
            color: BerryColor.borderSubtle,
            width: BerryBorderWidth.hairline,
          ),
        ),
      ),
      child: Row(
        children: [
          const Icon(
            Icons.error_outline,
            size: BerrySize.iconMd,
            color: BerryColor.semanticDanger,
          ),
          const SizedBox(width: BerrySpace.s3),
          Expanded(
            child: Text(message, style: BerryTypography.bodyMd, maxLines: 2),
          ),
          if (onRetry != null)
            TextButton(onPressed: onRetry, child: const Text('Retry'))
          else
            const SizedBox.shrink(),
        ],
      ),
    );
  }
}
