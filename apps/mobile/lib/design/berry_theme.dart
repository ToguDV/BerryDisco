import 'package:material_ui/material_ui.dart';

import 'tokens.g.dart';

/// The app theme, assembled only from generated tokens.
///
/// No colour, size or duration is written here: every value is a member of
/// `tokens.g.dart`, which is produced from `design/tokens.json` (ADR-0009).
ThemeData buildBerryTheme() {
  const scheme = ColorScheme(
    brightness: Brightness.dark,
    primary: BerryColor.accentBerry500,
    onPrimary: BerryColor.textOnAccent,
    primaryContainer: BerryColor.accentBerry600,
    onPrimaryContainer: BerryColor.textPrimary,
    secondary: BerryColor.accentViolet500,
    onSecondary: BerryColor.textInverse,
    tertiary: BerryColor.accentTeal500,
    onTertiary: BerryColor.textInverse,
    error: BerryColor.semanticDanger,
    onError: BerryColor.textInverse,
    surface: BerryColor.surfaceDefault,
    onSurface: BerryColor.textPrimary,
    surfaceContainerLowest: BerryColor.surfaceSunken,
    surfaceContainerLow: BerryColor.surfaceCanvas,
    surfaceContainer: BerryColor.surfaceDefault,
    surfaceContainerHigh: BerryColor.surfaceRaised,
    surfaceContainerHighest: BerryColor.surfaceOverlay,
    outline: BerryColor.borderControl,
    outlineVariant: BerryColor.borderSubtle,
  );

  return ThemeData(
    useMaterial3: true,
    colorScheme: scheme,
    scaffoldBackgroundColor: BerryColor.surfaceCanvas,
    canvasColor: BerryColor.surfaceCanvas,
    dividerColor: BerryColor.borderSubtle,
    splashFactory: InkSparkle.splashFactory,
    extensions: const <ThemeExtension<dynamic>>[BerryTokens.berryDark],
    textTheme: const TextTheme(
      displayLarge: BerryTypography.displayLg,
      displayMedium: BerryTypography.displayMd,
      headlineLarge: BerryTypography.displayLg,
      titleLarge: BerryTypography.titleLg,
      titleMedium: BerryTypography.titleMd,
      titleSmall: BerryTypography.titleSm,
      bodyLarge: BerryTypography.bodyLg,
      bodyMedium: BerryTypography.bodyMd,
      bodySmall: BerryTypography.bodySm,
      labelLarge: BerryTypography.labelMd,
      labelMedium: BerryTypography.labelMd,
      labelSmall: BerryTypography.labelXs,
    ),
    appBarTheme: const AppBarTheme(
      backgroundColor: BerryColor.surfaceCanvas,
      foregroundColor: BerryColor.textPrimary,
      surfaceTintColor: Colors.transparent,
      elevation: 0,
      scrolledUnderElevation: 0,
      centerTitle: false,
      titleTextStyle: BerryTypography.titleLg,
      toolbarHeight: BerryLayout.mobileAppbarHeight,
    ),
    bottomNavigationBarTheme: const BottomNavigationBarThemeData(
      backgroundColor: BerryColor.surfaceSunken,
      selectedItemColor: BerryColor.accentBerry500,
      unselectedItemColor: BerryColor.textTertiary,
      type: BottomNavigationBarType.fixed,
      selectedLabelStyle: BerryTypography.labelXs,
      unselectedLabelStyle: BerryTypography.labelXs,
    ),
    iconTheme: const IconThemeData(
      color: BerryColor.textSecondary,
      size: BerrySize.iconLg,
    ),
    listTileTheme: const ListTileThemeData(
      iconColor: BerryColor.textSecondary,
      textColor: BerryColor.textPrimary,
      minVerticalPadding: BerrySpace.s2,
    ),
    inputDecorationTheme: InputDecorationTheme(
      filled: true,
      fillColor: BerryColor.surfaceDefault,
      hintStyle: BerryTypography.bodyMd.copyWith(
        color: BerryComponent.inputPlaceholder,
      ),
      labelStyle: BerryTypography.bodyMd.copyWith(
        color: BerryColor.textSecondary,
      ),
      floatingLabelStyle: BerryTypography.labelMd.copyWith(
        color: BerryColor.textSecondary,
      ),
      contentPadding: const EdgeInsets.symmetric(
        horizontal: BerrySpace.s4,
        vertical: BerrySpace.s3,
      ),
      border: const OutlineInputBorder(
        borderRadius: BorderRadius.all(Radius.circular(BerryRadius.sm)),
        borderSide: BorderSide(color: BerryComponent.inputBorder),
      ),
      enabledBorder: const OutlineInputBorder(
        borderRadius: BorderRadius.all(Radius.circular(BerryRadius.sm)),
        borderSide: BorderSide(color: BerryComponent.inputBorder),
      ),
      focusedBorder: const OutlineInputBorder(
        borderRadius: BorderRadius.all(Radius.circular(BerryRadius.sm)),
        borderSide: BorderSide(
          color: BerryComponent.inputBorderFocus,
          width: BerryBorderWidth.focus,
        ),
      ),
      errorStyle: BerryTypography.bodySm.copyWith(
        color: BerryColor.semanticDanger,
      ),
    ),
    filledButtonTheme: FilledButtonThemeData(
      style: FilledButton.styleFrom(
        minimumSize: const Size.fromHeight(BerrySize.controlLg),
        backgroundColor: BerryComponent.buttonPrimaryBg,
        foregroundColor: BerryComponent.buttonPrimaryText,
        disabledBackgroundColor: BerryColor.surfaceRaised,
        disabledForegroundColor: BerryColor.textDisabled,
        textStyle: BerryTypography.labelMd,
        shape: const RoundedRectangleBorder(
          borderRadius: BorderRadius.all(
            Radius.circular(BerryComponent.buttonPrimaryRadius),
          ),
        ),
      ),
    ),
    textButtonTheme: TextButtonThemeData(
      style: TextButton.styleFrom(
        foregroundColor: BerryColor.accentBerry400,
        textStyle: BerryTypography.labelMd,
        minimumSize: const Size(
          BerrySize.touchTargetMin,
          BerrySize.touchTargetMin,
        ),
      ),
    ),
    snackBarTheme: const SnackBarThemeData(
      backgroundColor: BerryColor.surfaceOverlay,
      contentTextStyle: BerryTypography.bodyMd,
      behavior: SnackBarBehavior.floating,
    ),
    progressIndicatorTheme: const ProgressIndicatorThemeData(
      color: BerryColor.accentBerry500,
      linearTrackColor: BerryComponent.playerProgressTrack,
    ),
    pageTransitionsTheme: const PageTransitionsTheme(
      builders: <TargetPlatform, PageTransitionsBuilder>{
        TargetPlatform.android: ZoomPageTransitionsBuilder(),
      },
    ),
  );
}
