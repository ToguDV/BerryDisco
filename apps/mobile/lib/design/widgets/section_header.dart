import 'package:material_ui/material_ui.dart';

import '../../design/tokens.g.dart';

/// Section eyebrow: the `label-xs` typography token, which is the only token that
/// asks for uppercase. `TextStyle` cannot transform characters, so the flag is
/// applied here rather than by a screen (`tokens.g.dart`).
class SectionHeader extends StatelessWidget {
  const SectionHeader(this.label, {super.key});

  /// A name, never a sentence.
  final String label;

  @override
  Widget build(BuildContext context) {
    return Padding(
      padding: const EdgeInsets.fromLTRB(
        BerryLayout.mobileScreenGutter,
        BerrySpace.s4,
        BerryLayout.mobileScreenGutter,
        BerrySpace.s2,
      ),
      child: Text(
        BerryTypography.labelXsUppercase ? label.toUpperCase() : label,
        style: BerryTypography.labelXs.copyWith(color: BerryColor.textTertiary),
      ),
    );
  }
}
