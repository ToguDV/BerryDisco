import 'package:material_ui/material_ui.dart';

import '../../../design/tokens.g.dart';

/// Cold-start screen while the stored refresh token is rotated.
///
/// A static word, not a spinner: the restore is a keystore read plus one request,
/// and a rotating circle for that is exactly what DESIGN.md P3 rejects.
class RestoringScreen extends StatelessWidget {
  const RestoringScreen({super.key});

  @override
  Widget build(BuildContext context) {
    return Scaffold(
      body: Center(
        child: Text(
          'BerryDisco',
          style: BerryTypography.titleLg.copyWith(
            color: BerryColor.textSecondary,
          ),
        ),
      ),
    );
  }
}
