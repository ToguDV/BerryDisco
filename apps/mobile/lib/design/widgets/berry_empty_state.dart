import 'package:material_ui/material_ui.dart';

import '../tokens.g.dart';

/// Icon, at most three words and one action (DESIGN.md §7 copy budget).
///
/// There is no explanatory paragraph: if the state needs a sentence, the state
/// is wrong.
class BerryEmptyState extends StatelessWidget {
  const BerryEmptyState({
    required this.icon,
    required this.label,
    this.action,
    super.key,
  });

  final IconData icon;

  /// Three words at most.
  final String label;

  /// The single next action, or null when this client cannot offer one yet.
  final Widget? action;

  @override
  Widget build(BuildContext context) {
    return Center(
      child: Padding(
        padding: const EdgeInsets.all(BerrySpace.s6),
        child: Column(
          mainAxisSize: MainAxisSize.min,
          children: [
            Icon(icon, size: BerrySize.iconXl, color: BerryColor.textTertiary),
            const SizedBox(height: BerrySpace.s4),
            Text(
              label,
              style: BerryTypography.titleMd.copyWith(
                color: BerryColor.textSecondary,
              ),
              textAlign: TextAlign.center,
            ),
            if (action != null) ...[
              const SizedBox(height: BerrySpace.s4),
              action!,
            ],
          ],
        ),
      ),
    );
  }
}
