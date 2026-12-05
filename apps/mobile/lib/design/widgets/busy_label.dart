import 'package:material_ui/material_ui.dart';

import '../tokens.g.dart';

/// Primary-button label while a call is in flight: the label stays, a spinner is
/// added. It never collapses to `…` (DESIGN.md §7).
class BusyLabel extends StatelessWidget {
  const BusyLabel(this.label, {super.key});

  /// Verb + object, at most three words.
  final String label;

  @override
  Widget build(BuildContext context) {
    return Row(
      mainAxisSize: MainAxisSize.min,
      children: [
        SizedBox(
          width: BerrySize.iconSm,
          height: BerrySize.iconSm,
          child: const CircularProgressIndicator(strokeWidth: 2),
        ),
        const SizedBox(width: BerrySpace.s2),
        Text(label),
      ],
    );
  }
}
