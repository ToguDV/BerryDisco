import 'package:material_ui/material_ui.dart';

import '../tokens.g.dart';

/// A static placeholder block.
///
/// Skeletons mirror the layout and never shimmer or pulse (DESIGN.md R3,
/// anti-pattern 22); motion here would compete with the content.
class BerrySkeleton extends StatelessWidget {
  const BerrySkeleton({
    required this.width,
    required this.height,
    this.radius = BerryRadius.xs,
    super.key,
  });

  final double width;
  final double height;
  final double radius;

  @override
  Widget build(BuildContext context) {
    return Container(
      width: width,
      height: height,
      decoration: BoxDecoration(
        color: BerryColor.surfaceRaised,
        borderRadius: BorderRadius.circular(radius),
      ),
    );
  }
}

/// A column of row-shaped skeletons, for a list that is still loading its first
/// page. `count` mirrors what the list is expected to show, not what it has.
class BerrySkeletonRows extends StatelessWidget {
  const BerrySkeletonRows({
    this.count = 12,
    this.height = BerryLayout.mobileRowHeight,
    super.key,
  });

  final int count;
  final double height;

  @override
  Widget build(BuildContext context) {
    return ListView.builder(
      physics: const NeverScrollableScrollPhysics(),
      itemCount: count,
      itemBuilder: (context, index) => SizedBox(
        height: height,
        child: Padding(
          padding: const EdgeInsets.symmetric(
            horizontal: BerryLayout.mobileScreenGutter,
            vertical: BerrySpace.s2,
          ),
          child: Row(
            children: [
              const BerrySkeleton(
                width: BerrySize.artworkRow,
                height: BerrySize.artworkRow,
                radius: BerryRadius.sm,
              ),
              const SizedBox(width: BerrySpace.s3),
              Expanded(
                child: Column(
                  crossAxisAlignment: CrossAxisAlignment.start,
                  mainAxisAlignment: MainAxisAlignment.center,
                  children: const [
                    BerrySkeleton(width: BerrySpace.s20, height: BerrySpace.s3),
                    SizedBox(height: BerrySpace.s2),
                    BerrySkeleton(width: BerrySpace.s12, height: BerrySpace.s2),
                  ],
                ),
              ),
            ],
          ),
        ),
      ),
    );
  }
}
