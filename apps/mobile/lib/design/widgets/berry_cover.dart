import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:material_ui/material_ui.dart';

import '../../core/media/cover_providers.dart';
import '../../core/media/cover_reference.dart';
import '../tokens.g.dart';
import 'artwork_monogram.dart';

/// Square artwork with the monogram as its permanent fallback.
///
/// The image replaces the placeholder when it arrives; it never sits under an
/// overlay and is never tinted, because it is user content (`design/DESIGN.md`
/// R3). While it loads, offline, or when the server says `no_cover`, the monogram
/// stays — no spinner, no shimmer, no empty box.
class BerryCover extends ConsumerWidget {
  const BerryCover({
    required this.reference,
    required this.label,
    required this.size,
    this.radius = BerryRadius.sm,
    super.key,
  });

  /// Which server object the artwork belongs to.
  final CoverReference reference;

  /// Monogram fallback text: a title or an artist name.
  final String label;

  final double size;
  final double radius;

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final cover = ref.watch(coverProvider(reference));
    final bytes = cover.value;
    if (bytes == null || bytes.isEmpty) {
      return ArtworkMonogram(label: label, size: size, radius: radius);
    }
    return ClipRRect(
      borderRadius: BorderRadius.circular(radius),
      child: Image.memory(
        bytes,
        width: size,
        height: size,
        fit: BoxFit.cover,
        gaplessPlayback: true,
        // The row or cell next to it already names the item; a second label
        // repeats it to a screen reader.
        excludeFromSemantics: true,
      ),
    );
  }
}
