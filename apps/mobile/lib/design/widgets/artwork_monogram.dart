import 'package:material_ui/material_ui.dart';

import '../tokens.g.dart';

/// Flat cover placeholder: a `color.artwork.*` surface with a monogram.
///
/// No gradient, no blur and no shimmer (DESIGN.md R3). Real artwork is user
/// content and is never tinted; when cover fetching lands the image replaces
/// this block, it does not sit under an overlay.
class ArtworkMonogram extends StatelessWidget {
  const ArtworkMonogram({
    required this.label,
    required this.size,
    this.radius = BerryRadius.sm,
    super.key,
  });

  /// Text the monogram is taken from: a title, an artist name, a genre name.
  final String label;

  /// Square edge length in logical pixels.
  final double size;

  final double radius;

  /// The six flat placeholder surfaces from `color.artwork`.
  static const List<Color> palette = <Color>[
    BerryColor.artwork1,
    BerryColor.artwork2,
    BerryColor.artwork3,
    BerryColor.artwork4,
    BerryColor.artwork5,
    BerryColor.artwork6,
  ];

  /// Deterministic palette index, so a row keeps its colour between rebuilds and
  /// after a restart, without storing anything.
  static int paletteIndexFor(String label) {
    var hash = 0;
    for (final unit in label.codeUnits) {
      hash = (hash * 31 + unit) & 0x7fffffff;
    }
    return hash % palette.length;
  }

  /// First character of the first non-empty word, uppercased.
  static String monogramFor(String label) {
    for (final word in label.trim().split(RegExp(r'\s+'))) {
      if (word.isNotEmpty) return word.characters.first.toUpperCase();
    }
    return '?';
  }

  @override
  Widget build(BuildContext context) {
    return Container(
      width: size,
      height: size,
      decoration: BoxDecoration(
        color: palette[paletteIndexFor(label)],
        borderRadius: BorderRadius.circular(radius),
      ),
      alignment: Alignment.center,
      child: Text(
        monogramFor(label),
        style: BerryTypography.titleMd.copyWith(fontSize: size * 0.4),
        semanticsLabel: null,
      ),
    );
  }
}
