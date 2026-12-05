// GENERATED FILE — DO NOT EDIT.
//
// Produced from design/tokens.json by
// packages/design-tokens/scripts/generate-tokens.mjs (ADR-0009). Regenerate with:
//
//   pnpm tokens
//
// tokens.json version: 1.2.0 · theme: berry-dark
//
// No other file in apps/mobile may declare a colour, spacing, radius or duration.

import 'package:material_ui/material_ui.dart';

/// Tokens from the `color` group.
abstract final class BerryColor {
  /// `color.base.black`.
  static const Color baseBlack = Color(0xFF000000);

  /// `color.base.white`.
  static const Color baseWhite = Color(0xFFFFFFFF);

  /// `color.surface.canvas`.
  static const Color surfaceCanvas = Color(0xFF0B0A0E);

  /// `color.surface.sunken`.
  static const Color surfaceSunken = Color(0xFF07060A);

  /// `color.surface.default`.
  static const Color surfaceDefault = Color(0xFF141219);

  /// `color.surface.raised`.
  static const Color surfaceRaised = Color(0xFF1B1822);

  /// `color.surface.overlay`.
  static const Color surfaceOverlay = Color(0xFF241F2D);

  /// `color.surface.selected`.
  static const Color surfaceSelected = Color(0xFF2A1724);

  /// `color.border.subtle`.
  static const Color borderSubtle = Color(0xFF2A2433);

  /// `color.border.strong`.
  static const Color borderStrong = Color(0xFF3A3245);

  /// `color.border.control`.
  static const Color borderControl = Color(0xFF665C74);

  /// `color.border.inverse`.
  static const Color borderInverse = Color(0x1FFFFFFF);

  /// `color.text.primary`.
  static const Color textPrimary = Color(0xFFF5F2F8);

  /// `color.text.secondary`.
  static const Color textSecondary = Color(0xFFB0A7BC);

  /// `color.text.tertiary`.
  static const Color textTertiary = Color(0xFF8B8297);

  /// `color.text.disabled`.
  static const Color textDisabled = Color(0xFF564E62);

  /// `color.text.inverse`.
  static const Color textInverse = Color(0xFF0B0A0E);

  /// `color.text.on-accent`.
  static const Color textOnAccent = Color(0xFF1A0510);

  /// `color.accent.berry.300`.
  static const Color accentBerry300 = Color(0xFFFF9BC0);

  /// `color.accent.berry.400`.
  static const Color accentBerry400 = Color(0xFFFF6FA5);

  /// `color.accent.berry.500`.
  static const Color accentBerry500 = Color(0xFFF0478B);

  /// `color.accent.berry.600`.
  static const Color accentBerry600 = Color(0xFFC9276B);

  /// `color.accent.berry.700`.
  static const Color accentBerry700 = Color(0xFF97154E);

  /// `color.accent.violet.300`.
  static const Color accentViolet300 = Color(0xFFC7B6FE);

  /// `color.accent.violet.400`.
  static const Color accentViolet400 = Color(0xFFA78BFA);

  /// `color.accent.violet.500`.
  static const Color accentViolet500 = Color(0xFF8B6CF0);

  /// `color.accent.violet.600`.
  static const Color accentViolet600 = Color(0xFF6D4FD1);

  /// `color.accent.teal.400`.
  static const Color accentTeal400 = Color(0xFF5EEAD4);

  /// `color.accent.teal.500`.
  static const Color accentTeal500 = Color(0xFF2ED3C6);

  /// `color.semantic.success`.
  static const Color semanticSuccess = Color(0xFF3DDC97);

  /// `color.semantic.warning`.
  static const Color semanticWarning = Color(0xFFFFB020);

  /// `color.semantic.danger`.
  static const Color semanticDanger = Color(0xFFFF5C5C);

  /// `color.semantic.info`.
  static const Color semanticInfo = Color(0xFF57B8FF);

  /// `color.artwork.1`.
  static const Color artwork1 = Color(0xFF2E2733);

  /// `color.artwork.2`.
  static const Color artwork2 = Color(0xFF263A38);

  /// `color.artwork.3`.
  static const Color artwork3 = Color(0xFF3A2B3A);

  /// `color.artwork.4`.
  static const Color artwork4 = Color(0xFF2B3444);

  /// `color.artwork.5`.
  static const Color artwork5 = Color(0xFF3B3227);

  /// `color.artwork.6`.
  static const Color artwork6 = Color(0xFF33263C);

  /// `color.status.online`.
  static const Color statusOnline = Color(0xFF3DDC97);

  /// `color.status.offline`.
  static const Color statusOffline = Color(0xFF7C7389);

  /// `color.status.syncing`.
  static const Color statusSyncing = Color(0xFF57B8FF);

  /// `color.status.error`.
  static const Color statusError = Color(0xFFFF5C5C);

  /// `color.scrim.modal`.
  static const Color scrimModal = Color(0xB807060A);

  /// `color.scrim.player`.
  static const Color scrimPlayer = Color(0x8F07060A);
}

/// Tokens from the `font` group.
abstract final class BerryFont {
  /// Font stack for `font.sans`, in fallback order.
  static const List<String> sans = <String>['Bricolage Grotesque', 'Inter', 'system-ui', '-apple-system', 'Segoe UI', 'Roboto', 'sans-serif'];

  /// Primary family of `font.sans`.
  static const String sansPrimary = 'Bricolage Grotesque';

  /// Fallback families of `font.sans`.
  static const List<String> sansFallback = <String>['Inter', 'Segoe UI', 'Roboto'];

  /// Font stack for `font.numeric`, in fallback order.
  static const List<String> numeric = <String>['JetBrains Mono', 'SFMono-Regular', 'Roboto Mono', 'monospace'];

  /// Primary family of `font.numeric`.
  static const String numericPrimary = 'JetBrains Mono';

  /// Fallback families of `font.numeric`.
  static const List<String> numericFallback = <String>['SFMono-Regular', 'Roboto Mono'];
}

/// Tokens from the `typography` group.
abstract final class BerryTypography {
  /// `typography.display-lg`.
  static const TextStyle displayLg = TextStyle(fontFamily: BerryFont.sansPrimary, fontFamilyFallback: BerryFont.sansFallback, fontSize: 40, height: 1.1, fontWeight: FontWeight.w700, letterSpacing: -0.8);

  /// `typography.display-md`.
  static const TextStyle displayMd = TextStyle(fontFamily: BerryFont.sansPrimary, fontFamilyFallback: BerryFont.sansFallback, fontSize: 32, height: 1.125, fontWeight: FontWeight.w700, letterSpacing: -0.64);

  /// `typography.title-lg`.
  static const TextStyle titleLg = TextStyle(fontFamily: BerryFont.sansPrimary, fontFamilyFallback: BerryFont.sansFallback, fontSize: 20, height: 1.4, fontWeight: FontWeight.w600, letterSpacing: -0.2);

  /// `typography.title-md`.
  static const TextStyle titleMd = TextStyle(fontFamily: BerryFont.sansPrimary, fontFamilyFallback: BerryFont.sansFallback, fontSize: 17, height: 1.4118, fontWeight: FontWeight.w600, letterSpacing: -0.17);

  /// `typography.title-sm`.
  static const TextStyle titleSm = TextStyle(fontFamily: BerryFont.sansPrimary, fontFamilyFallback: BerryFont.sansFallback, fontSize: 15, height: 1.3333, fontWeight: FontWeight.w600, letterSpacing: 0);

  /// `typography.body-lg`.
  static const TextStyle bodyLg = TextStyle(fontFamily: BerryFont.sansPrimary, fontFamilyFallback: BerryFont.sansFallback, fontSize: 15, height: 1.4667, fontWeight: FontWeight.w400, letterSpacing: 0);

  /// `typography.body-md`.
  static const TextStyle bodyMd = TextStyle(fontFamily: BerryFont.sansPrimary, fontFamilyFallback: BerryFont.sansFallback, fontSize: 14, height: 1.4286, fontWeight: FontWeight.w400, letterSpacing: 0);

  /// `typography.body-sm`.
  static const TextStyle bodySm = TextStyle(fontFamily: BerryFont.sansPrimary, fontFamilyFallback: BerryFont.sansFallback, fontSize: 13, height: 1.3846, fontWeight: FontWeight.w400, letterSpacing: 0);

  /// `typography.label-md`.
  static const TextStyle labelMd = TextStyle(fontFamily: BerryFont.sansPrimary, fontFamilyFallback: BerryFont.sansFallback, fontSize: 13, height: 1.2308, fontWeight: FontWeight.w500, letterSpacing: 0);

  /// `typography.label-xs`.
  static const TextStyle labelXs = TextStyle(fontFamily: BerryFont.sansPrimary, fontFamilyFallback: BerryFont.sansFallback, fontSize: 11, height: 1.2727, fontWeight: FontWeight.w600, letterSpacing: 0.66);

  /// `typography.label-xs` asks for uppercase; TextStyle cannot transform characters, so the widget applies it.
  static const bool labelXsUppercase = true;

  /// `typography.numeric-md`.
  static const TextStyle numericMd = TextStyle(fontFamily: BerryFont.numericPrimary, fontFamilyFallback: BerryFont.numericFallback, fontSize: 13, height: 1.3846, fontWeight: FontWeight.w400, letterSpacing: 0);
}

/// Tokens from the `space` group.
abstract final class BerrySpace {
  /// `space.0`.
  static const double s0 = 0;

  /// `space.1`.
  static const double s1 = 4;

  /// `space.2`.
  static const double s2 = 8;

  /// `space.3`.
  static const double s3 = 12;

  /// `space.4`.
  static const double s4 = 16;

  /// `space.5`.
  static const double s5 = 20;

  /// `space.6`.
  static const double s6 = 24;

  /// `space.8`.
  static const double s8 = 32;

  /// `space.10`.
  static const double s10 = 40;

  /// `space.12`.
  static const double s12 = 48;

  /// `space.16`.
  static const double s16 = 64;

  /// `space.20`.
  static const double s20 = 80;

  /// `space.px`.
  static const double px = 1;
}

/// Tokens from the `radius` group.
abstract final class BerryRadius {
  /// `radius.xs`.
  static const double xs = 4;

  /// `radius.sm`.
  static const double sm = 6;

  /// `radius.md`.
  static const double md = 10;

  /// `radius.lg`.
  static const double lg = 14;

  /// `radius.xl`.
  static const double xl = 20;

  /// `radius.pill`.
  static const double pill = 999;
}

/// Tokens from the `borderwidth` group.
abstract final class BerryBorderWidth {
  /// `border-width.hairline`.
  static const double hairline = 1;

  /// `border-width.focus`.
  static const double focus = 2;
}

/// Tokens from the `shadow` group.
abstract final class BerryShadow {
  /// `shadow.1`.
  static const BoxShadow elevation1 = BoxShadow(color: Color(0x66000000), offset: Offset(0, 1), blurRadius: 2);

  /// `shadow.2`.
  static const BoxShadow elevation2 = BoxShadow(color: Color(0x73000000), offset: Offset(0, 4), blurRadius: 16);

  /// `shadow.3`.
  static const BoxShadow elevation3 = BoxShadow(color: Color(0x8C000000), offset: Offset(0, 12), blurRadius: 40);
}

/// Tokens from the `motion` group.
abstract final class BerryMotion {
  /// `motion.duration.instant`.
  static const Duration durationInstant = Duration(milliseconds: 80);

  /// `motion.duration.fast`.
  static const Duration durationFast = Duration(milliseconds: 140);

  /// `motion.duration.base`.
  static const Duration durationBase = Duration(milliseconds: 220);

  /// `motion.duration.slow`.
  static const Duration durationSlow = Duration(milliseconds: 320);

  /// `motion.easing.standard`.
  static const Cubic easingStandard = Cubic(0.2, 0, 0, 1);

  /// `motion.easing.decelerate`.
  static const Cubic easingDecelerate = Cubic(0, 0, 0, 1);

  /// `motion.easing.accelerate`.
  static const Cubic easingAccelerate = Cubic(0.3, 0, 1, 1);

  /// `motion.easing.emphasized`.
  static const Cubic easingEmphasized = Cubic(0.2, 0, 0, 1);

  /// `motion.reduced-motion.override`.
  static const Duration reducedMotionOverride = Duration.zero;
}

/// Tokens from the `opacity` group.
abstract final class BerryOpacity {
  /// `opacity.disabled`.
  static const double disabled = 0.38;

  /// `opacity.muted`.
  static const double muted = 0.64;

  /// `opacity.hover-scrim`.
  static const double hoverScrim = 0.08;

  /// `opacity.pressed-scrim`.
  static const double pressedScrim = 0.16;
}

/// Tokens from the `zindex` group.
abstract final class BerryZIndex {
  /// `z.base`.
  static const double base = 0;

  /// `z.sticky-header`.
  static const double stickyHeader = 10;

  /// `z.player-bar`.
  static const double playerBar = 20;

  /// `z.drawer`.
  static const double drawer = 30;

  /// `z.modal`.
  static const double modal = 40;

  /// `z.toast`.
  static const double toast = 50;

  /// `z.tooltip`.
  static const double tooltip = 60;
}

/// Tokens from the `size` group.
abstract final class BerrySize {
  /// `size.icon.sm`.
  static const double iconSm = 16;

  /// `size.icon.md`.
  static const double iconMd = 20;

  /// `size.icon.lg`.
  static const double iconLg = 24;

  /// `size.icon.xl`.
  static const double iconXl = 32;

  /// `size.control.sm`.
  static const double controlSm = 28;

  /// `size.control.md`.
  static const double controlMd = 36;

  /// `size.control.lg`.
  static const double controlLg = 44;

  /// `size.control.xl`.
  static const double controlXl = 56;

  /// `size.touch-target-min`.
  static const double touchTargetMin = 48;

  /// `size.artwork.thumb`.
  static const double artworkThumb = 40;

  /// `size.artwork.row`.
  static const double artworkRow = 56;

  /// `size.artwork.card`.
  static const double artworkCard = 168;

  /// `size.artwork.detail`.
  static const double artworkDetail = 240;
}

/// Tokens from the `layout` group.
abstract final class BerryLayout {
  /// `layout.desktop.sidebar-width`.
  static const double desktopSidebarWidth = 248;

  /// `layout.desktop.sidebar-width-collapsed`.
  static const double desktopSidebarWidthCollapsed = 72;

  /// `layout.desktop.player-bar-height`.
  static const double desktopPlayerBarHeight = 88;

  /// `layout.desktop.topbar-height`.
  static const double desktopTopbarHeight = 56;

  /// `layout.desktop.content-max-width`.
  static const double desktopContentMaxWidth = 1440;

  /// `layout.desktop.content-gutter`.
  static const double desktopContentGutter = 32;

  /// `layout.desktop.row-height-comfortable`.
  static const double desktopRowHeightComfortable = 48;

  /// `layout.desktop.row-height-compact`.
  static const double desktopRowHeightCompact = 36;

  /// `layout.desktop.queue-panel-width`.
  static const double desktopQueuePanelWidth = 360;

  /// `layout.mobile.appbar-height`.
  static const double mobileAppbarHeight = 56;

  /// `layout.mobile.mini-player-height`.
  static const double mobileMiniPlayerHeight = 64;

  /// `layout.mobile.bottom-nav-height`.
  static const double mobileBottomNavHeight = 72;

  /// `layout.mobile.sheet-handle-width`.
  static const double mobileSheetHandleWidth = 36;

  /// `layout.mobile.screen-gutter`.
  static const double mobileScreenGutter = 16;

  /// `layout.mobile.row-height`.
  static const double mobileRowHeight = 64;
}

/// Tokens from the `component` group.
abstract final class BerryComponent {
  /// `component.button.primary.bg`.
  static const Color buttonPrimaryBg = Color(0xFFF0478B);

  /// `component.button.primary.bg-hover`.
  static const Color buttonPrimaryBgHover = Color(0xFFFF6FA5);

  /// `component.button.primary.bg-pressed`.
  static const Color buttonPrimaryBgPressed = Color(0xFFEB6698);

  /// `component.button.primary.text`.
  static const Color buttonPrimaryText = Color(0xFF1A0510);

  /// `component.button.primary.height`.
  static const double buttonPrimaryHeight = 36;

  /// `component.button.primary.radius`.
  static const double buttonPrimaryRadius = 999;

  /// `component.button.primary.padding-x`.
  static const double buttonPrimaryPaddingX = 16;

  /// `component.button.secondary.bg`.
  static const Color buttonSecondaryBg = Color(0x00000000);

  /// `component.button.secondary.bg-hover`.
  static const Color buttonSecondaryBgHover = Color(0xFF1B1822);

  /// `component.button.secondary.text`.
  static const Color buttonSecondaryText = Color(0xFFF5F2F8);

  /// `component.button.secondary.border`.
  static const Color buttonSecondaryBorder = Color(0xFF3A3245);

  /// `component.button.secondary.height`.
  static const double buttonSecondaryHeight = 36;

  /// `component.button.secondary.radius`.
  static const double buttonSecondaryRadius = 999;

  /// `component.button.secondary.padding-x`.
  static const double buttonSecondaryPaddingX = 16;

  /// `component.button.ghost.bg-hover`.
  static const Color buttonGhostBgHover = Color(0xFF1B1822);

  /// `component.button.ghost.text`.
  static const Color buttonGhostText = Color(0xFFB0A7BC);

  /// `component.button.ghost.radius`.
  static const double buttonGhostRadius = 6;

  /// `component.button.destructive.bg`.
  static const Color buttonDestructiveBg = Color(0xFFFF5C5C);

  /// `component.button.destructive.text`.
  static const Color buttonDestructiveText = Color(0xFF0B0A0E);

  /// `component.input.bg`.
  static const Color inputBg = Color(0xFF141219);

  /// `component.input.bg-focus`.
  static const Color inputBgFocus = Color(0xFF241F2D);

  /// `component.input.border`.
  static const Color inputBorder = Color(0xFF665C74);

  /// `component.input.border-focus`.
  static const Color inputBorderFocus = Color(0xFFFF6FA5);

  /// `component.input.placeholder`.
  static const Color inputPlaceholder = Color(0xFF8B8297);

  /// `component.input.height`.
  static const double inputHeight = 36;

  /// `component.input.radius`.
  static const double inputRadius = 6;

  /// `component.focus-ring.color`.
  static const Color focusRingColor = Color(0xFFFF6FA5);

  /// `component.focus-ring.width`.
  static const double focusRingWidth = 2;

  /// `component.focus-ring.offset`.
  static const double focusRingOffset = 2;

  /// `component.table-row.bg-hover`.
  static const Color tableRowBgHover = Color(0xFF1B1822);

  /// `component.table-row.bg-selected`.
  static const Color tableRowBgSelected = Color(0xFF2A1724);

  /// `component.table-row.divider`.
  static const Color tableRowDivider = Color(0xFF2A2433);

  /// `component.table-row.height-comfortable`.
  static const double tableRowHeightComfortable = 48;

  /// `component.table-row.height-compact`.
  static const double tableRowHeightCompact = 36;

  /// `component.player.progress-track`.
  static const Color playerProgressTrack = Color(0xFF3A3245);

  /// `component.player.progress-fill`.
  static const Color playerProgressFill = Color(0xFFF0478B);

  /// `component.player.progress-buffer`.
  static const Color playerProgressBuffer = Color(0xFF3A3245);

  /// `component.player.waveform-fill`.
  static const Color playerWaveformFill = Color(0xFF2ED3C6);

  /// `component.player.waveform-played`.
  static const Color playerWaveformPlayed = Color(0xFFF0478B);

  /// `component.upload.dropzone-bg`.
  static const Color uploadDropzoneBg = Color(0x0FF0478B);

  /// `component.upload.dropzone-border`.
  static const Color uploadDropzoneBorder = Color(0xFFC9276B);

  /// `component.upload.progress-fill`.
  static const Color uploadProgressFill = Color(0xFF8B6CF0);

  /// `component.upload.progress-success`.
  static const Color uploadProgressSuccess = Color(0xFF3DDC97);

  /// `component.upload.progress-error`.
  static const Color uploadProgressError = Color(0xFFFF5C5C);

  /// `component.badge.bg`.
  static const Color badgeBg = Color(0xFF241F2D);

  /// `component.badge.text`.
  static const Color badgeText = Color(0xFFB0A7BC);

  /// `component.badge.radius`.
  static const double badgeRadius = 999;

  /// `component.badge.height`.
  static const double badgeHeight = 20;

  /// `component.badge.padding-x`.
  static const double badgePaddingX = 8;
}

/// Tokens from the `platform` group.
abstract final class BerryPlatform {
  /// `platform.desktop.density`.
  static const String desktopDensity = 'comfortable | compact';

  /// `platform.desktop.scrollbar`.
  static const String desktopScrollbar = 'thin, themed, always visible on hover';

  /// `platform.desktop.navigation`.
  static const String desktopNavigation = 'persistent left sidebar + bottom player bar';

  /// `platform.mobile.density`.
  static const String mobileDensity = 'comfortable';

  /// `platform.mobile.navigation`.
  static const String mobileNavigation = 'bottom nav (4 tabs) + mini player + full-screen sheet';

  /// `platform.mobile.min-target`.
  static const double mobileMinTarget = 48;
}

/// Every design token, as a theme extension.
///
/// The palette is dark-only before M3 (`design/tokens.json` `$theme: berry-dark`), so the
/// extension carries constants: [copyWith] and [lerp] return the instance they are
/// called on, and there is nothing to interpolate between.
///
/// Read it with `Theme.of(context).extension<BerryTokens>()!`, or `context.tokens`.
@immutable
final class BerryTokens extends ThemeExtension<BerryTokens> {
  /// Const constructor so the extension can be a single const instance per theme.
  const BerryTokens();

  /// The only theme in v1.
  static const BerryTokens berryDark = BerryTokens();

  @override
  BerryTokens copyWith() => this;

  @override
  BerryTokens lerp(BerryTokens? other, double t) => other ?? this;

  /// `color.base.black`.
  Color get baseBlack => BerryColor.baseBlack;

  /// `color.base.white`.
  Color get baseWhite => BerryColor.baseWhite;

  /// `color.surface.canvas`.
  Color get surfaceCanvas => BerryColor.surfaceCanvas;

  /// `color.surface.sunken`.
  Color get surfaceSunken => BerryColor.surfaceSunken;

  /// `color.surface.default`.
  Color get surfaceDefault => BerryColor.surfaceDefault;

  /// `color.surface.raised`.
  Color get surfaceRaised => BerryColor.surfaceRaised;

  /// `color.surface.overlay`.
  Color get surfaceOverlay => BerryColor.surfaceOverlay;

  /// `color.surface.selected`.
  Color get surfaceSelected => BerryColor.surfaceSelected;

  /// `color.border.subtle`.
  Color get borderSubtle => BerryColor.borderSubtle;

  /// `color.border.strong`.
  Color get borderStrong => BerryColor.borderStrong;

  /// `color.border.control`.
  Color get borderControl => BerryColor.borderControl;

  /// `color.border.inverse`.
  Color get borderInverse => BerryColor.borderInverse;

  /// `color.text.primary`.
  Color get textPrimary => BerryColor.textPrimary;

  /// `color.text.secondary`.
  Color get textSecondary => BerryColor.textSecondary;

  /// `color.text.tertiary`.
  Color get textTertiary => BerryColor.textTertiary;

  /// `color.text.disabled`.
  Color get textDisabled => BerryColor.textDisabled;

  /// `color.text.inverse`.
  Color get textInverse => BerryColor.textInverse;

  /// `color.text.on-accent`.
  Color get textOnAccent => BerryColor.textOnAccent;

  /// `color.accent.berry.300`.
  Color get accentBerry300 => BerryColor.accentBerry300;

  /// `color.accent.berry.400`.
  Color get accentBerry400 => BerryColor.accentBerry400;

  /// `color.accent.berry.500`.
  Color get accentBerry500 => BerryColor.accentBerry500;

  /// `color.accent.berry.600`.
  Color get accentBerry600 => BerryColor.accentBerry600;

  /// `color.accent.berry.700`.
  Color get accentBerry700 => BerryColor.accentBerry700;

  /// `color.accent.violet.300`.
  Color get accentViolet300 => BerryColor.accentViolet300;

  /// `color.accent.violet.400`.
  Color get accentViolet400 => BerryColor.accentViolet400;

  /// `color.accent.violet.500`.
  Color get accentViolet500 => BerryColor.accentViolet500;

  /// `color.accent.violet.600`.
  Color get accentViolet600 => BerryColor.accentViolet600;

  /// `color.accent.teal.400`.
  Color get accentTeal400 => BerryColor.accentTeal400;

  /// `color.accent.teal.500`.
  Color get accentTeal500 => BerryColor.accentTeal500;

  /// `color.semantic.success`.
  Color get semanticSuccess => BerryColor.semanticSuccess;

  /// `color.semantic.warning`.
  Color get semanticWarning => BerryColor.semanticWarning;

  /// `color.semantic.danger`.
  Color get semanticDanger => BerryColor.semanticDanger;

  /// `color.semantic.info`.
  Color get semanticInfo => BerryColor.semanticInfo;

  /// `color.artwork.1`.
  Color get artwork1 => BerryColor.artwork1;

  /// `color.artwork.2`.
  Color get artwork2 => BerryColor.artwork2;

  /// `color.artwork.3`.
  Color get artwork3 => BerryColor.artwork3;

  /// `color.artwork.4`.
  Color get artwork4 => BerryColor.artwork4;

  /// `color.artwork.5`.
  Color get artwork5 => BerryColor.artwork5;

  /// `color.artwork.6`.
  Color get artwork6 => BerryColor.artwork6;

  /// `color.status.online`.
  Color get statusOnline => BerryColor.statusOnline;

  /// `color.status.offline`.
  Color get statusOffline => BerryColor.statusOffline;

  /// `color.status.syncing`.
  Color get statusSyncing => BerryColor.statusSyncing;

  /// `color.status.error`.
  Color get statusError => BerryColor.statusError;

  /// `color.scrim.modal`.
  Color get scrimModal => BerryColor.scrimModal;

  /// `color.scrim.player`.
  Color get scrimPlayer => BerryColor.scrimPlayer;

  /// Font stack for `font.sans`, in fallback order.
  List<String> get sans => BerryFont.sans;

  /// Primary family of `font.sans`.
  String get sansPrimary => BerryFont.sansPrimary;

  /// Fallback families of `font.sans`.
  List<String> get sansFallback => BerryFont.sansFallback;

  /// Font stack for `font.numeric`, in fallback order.
  List<String> get numeric => BerryFont.numeric;

  /// Primary family of `font.numeric`.
  String get numericPrimary => BerryFont.numericPrimary;

  /// Fallback families of `font.numeric`.
  List<String> get numericFallback => BerryFont.numericFallback;

  /// `typography.display-lg`.
  TextStyle get displayLg => BerryTypography.displayLg;

  /// `typography.display-md`.
  TextStyle get displayMd => BerryTypography.displayMd;

  /// `typography.title-lg`.
  TextStyle get titleLg => BerryTypography.titleLg;

  /// `typography.title-md`.
  TextStyle get titleMd => BerryTypography.titleMd;

  /// `typography.title-sm`.
  TextStyle get titleSm => BerryTypography.titleSm;

  /// `typography.body-lg`.
  TextStyle get bodyLg => BerryTypography.bodyLg;

  /// `typography.body-md`.
  TextStyle get bodyMd => BerryTypography.bodyMd;

  /// `typography.body-sm`.
  TextStyle get bodySm => BerryTypography.bodySm;

  /// `typography.label-md`.
  TextStyle get labelMd => BerryTypography.labelMd;

  /// `typography.label-xs`.
  TextStyle get labelXs => BerryTypography.labelXs;

  /// `typography.label-xs` asks for uppercase; TextStyle cannot transform characters, so the widget applies it.
  bool get labelXsUppercase => BerryTypography.labelXsUppercase;

  /// `typography.numeric-md`.
  TextStyle get numericMd => BerryTypography.numericMd;

  /// `space.0`.
  double get s0 => BerrySpace.s0;

  /// `space.1`.
  double get s1 => BerrySpace.s1;

  /// `space.2`.
  double get s2 => BerrySpace.s2;

  /// `space.3`.
  double get s3 => BerrySpace.s3;

  /// `space.4`.
  double get s4 => BerrySpace.s4;

  /// `space.5`.
  double get s5 => BerrySpace.s5;

  /// `space.6`.
  double get s6 => BerrySpace.s6;

  /// `space.8`.
  double get s8 => BerrySpace.s8;

  /// `space.10`.
  double get s10 => BerrySpace.s10;

  /// `space.12`.
  double get s12 => BerrySpace.s12;

  /// `space.16`.
  double get s16 => BerrySpace.s16;

  /// `space.20`.
  double get s20 => BerrySpace.s20;

  /// `space.px`.
  double get px => BerrySpace.px;

  /// `radius.xs`.
  double get xs => BerryRadius.xs;

  /// `radius.sm`.
  double get sm => BerryRadius.sm;

  /// `radius.md`.
  double get md => BerryRadius.md;

  /// `radius.lg`.
  double get lg => BerryRadius.lg;

  /// `radius.xl`.
  double get xl => BerryRadius.xl;

  /// `radius.pill`.
  double get pill => BerryRadius.pill;

  /// `border-width.hairline`.
  double get hairline => BerryBorderWidth.hairline;

  /// `border-width.focus`.
  double get focus => BerryBorderWidth.focus;

  /// `shadow.1`.
  BoxShadow get elevation1 => BerryShadow.elevation1;

  /// `shadow.2`.
  BoxShadow get elevation2 => BerryShadow.elevation2;

  /// `shadow.3`.
  BoxShadow get elevation3 => BerryShadow.elevation3;

  /// `motion.duration.instant`.
  Duration get durationInstant => BerryMotion.durationInstant;

  /// `motion.duration.fast`.
  Duration get durationFast => BerryMotion.durationFast;

  /// `motion.duration.base`.
  Duration get durationBase => BerryMotion.durationBase;

  /// `motion.duration.slow`.
  Duration get durationSlow => BerryMotion.durationSlow;

  /// `motion.easing.standard`.
  Cubic get easingStandard => BerryMotion.easingStandard;

  /// `motion.easing.decelerate`.
  Cubic get easingDecelerate => BerryMotion.easingDecelerate;

  /// `motion.easing.accelerate`.
  Cubic get easingAccelerate => BerryMotion.easingAccelerate;

  /// `motion.easing.emphasized`.
  Cubic get easingEmphasized => BerryMotion.easingEmphasized;

  /// `motion.reduced-motion.override`.
  Duration get reducedMotionOverride => BerryMotion.reducedMotionOverride;

  /// `opacity.disabled`.
  double get disabled => BerryOpacity.disabled;

  /// `opacity.muted`.
  double get muted => BerryOpacity.muted;

  /// `opacity.hover-scrim`.
  double get hoverScrim => BerryOpacity.hoverScrim;

  /// `opacity.pressed-scrim`.
  double get pressedScrim => BerryOpacity.pressedScrim;

  /// `z.base`.
  double get base => BerryZIndex.base;

  /// `z.sticky-header`.
  double get stickyHeader => BerryZIndex.stickyHeader;

  /// `z.player-bar`.
  double get playerBar => BerryZIndex.playerBar;

  /// `z.drawer`.
  double get drawer => BerryZIndex.drawer;

  /// `z.modal`.
  double get modal => BerryZIndex.modal;

  /// `z.toast`.
  double get toast => BerryZIndex.toast;

  /// `z.tooltip`.
  double get tooltip => BerryZIndex.tooltip;

  /// `size.icon.sm`.
  double get iconSm => BerrySize.iconSm;

  /// `size.icon.md`.
  double get iconMd => BerrySize.iconMd;

  /// `size.icon.lg`.
  double get iconLg => BerrySize.iconLg;

  /// `size.icon.xl`.
  double get iconXl => BerrySize.iconXl;

  /// `size.control.sm`.
  double get controlSm => BerrySize.controlSm;

  /// `size.control.md`.
  double get controlMd => BerrySize.controlMd;

  /// `size.control.lg`.
  double get controlLg => BerrySize.controlLg;

  /// `size.control.xl`.
  double get controlXl => BerrySize.controlXl;

  /// `size.touch-target-min`.
  double get touchTargetMin => BerrySize.touchTargetMin;

  /// `size.artwork.thumb`.
  double get artworkThumb => BerrySize.artworkThumb;

  /// `size.artwork.row`.
  double get artworkRow => BerrySize.artworkRow;

  /// `size.artwork.card`.
  double get artworkCard => BerrySize.artworkCard;

  /// `size.artwork.detail`.
  double get artworkDetail => BerrySize.artworkDetail;

  /// `layout.desktop.sidebar-width`.
  double get desktopSidebarWidth => BerryLayout.desktopSidebarWidth;

  /// `layout.desktop.sidebar-width-collapsed`.
  double get desktopSidebarWidthCollapsed => BerryLayout.desktopSidebarWidthCollapsed;

  /// `layout.desktop.player-bar-height`.
  double get desktopPlayerBarHeight => BerryLayout.desktopPlayerBarHeight;

  /// `layout.desktop.topbar-height`.
  double get desktopTopbarHeight => BerryLayout.desktopTopbarHeight;

  /// `layout.desktop.content-max-width`.
  double get desktopContentMaxWidth => BerryLayout.desktopContentMaxWidth;

  /// `layout.desktop.content-gutter`.
  double get desktopContentGutter => BerryLayout.desktopContentGutter;

  /// `layout.desktop.row-height-comfortable`.
  double get desktopRowHeightComfortable => BerryLayout.desktopRowHeightComfortable;

  /// `layout.desktop.row-height-compact`.
  double get desktopRowHeightCompact => BerryLayout.desktopRowHeightCompact;

  /// `layout.desktop.queue-panel-width`.
  double get desktopQueuePanelWidth => BerryLayout.desktopQueuePanelWidth;

  /// `layout.mobile.appbar-height`.
  double get mobileAppbarHeight => BerryLayout.mobileAppbarHeight;

  /// `layout.mobile.mini-player-height`.
  double get mobileMiniPlayerHeight => BerryLayout.mobileMiniPlayerHeight;

  /// `layout.mobile.bottom-nav-height`.
  double get mobileBottomNavHeight => BerryLayout.mobileBottomNavHeight;

  /// `layout.mobile.sheet-handle-width`.
  double get mobileSheetHandleWidth => BerryLayout.mobileSheetHandleWidth;

  /// `layout.mobile.screen-gutter`.
  double get mobileScreenGutter => BerryLayout.mobileScreenGutter;

  /// `layout.mobile.row-height`.
  double get mobileRowHeight => BerryLayout.mobileRowHeight;

  /// `component.button.primary.bg`.
  Color get buttonPrimaryBg => BerryComponent.buttonPrimaryBg;

  /// `component.button.primary.bg-hover`.
  Color get buttonPrimaryBgHover => BerryComponent.buttonPrimaryBgHover;

  /// `component.button.primary.bg-pressed`.
  Color get buttonPrimaryBgPressed => BerryComponent.buttonPrimaryBgPressed;

  /// `component.button.primary.text`.
  Color get buttonPrimaryText => BerryComponent.buttonPrimaryText;

  /// `component.button.primary.height`.
  double get buttonPrimaryHeight => BerryComponent.buttonPrimaryHeight;

  /// `component.button.primary.radius`.
  double get buttonPrimaryRadius => BerryComponent.buttonPrimaryRadius;

  /// `component.button.primary.padding-x`.
  double get buttonPrimaryPaddingX => BerryComponent.buttonPrimaryPaddingX;

  /// `component.button.secondary.bg`.
  Color get buttonSecondaryBg => BerryComponent.buttonSecondaryBg;

  /// `component.button.secondary.bg-hover`.
  Color get buttonSecondaryBgHover => BerryComponent.buttonSecondaryBgHover;

  /// `component.button.secondary.text`.
  Color get buttonSecondaryText => BerryComponent.buttonSecondaryText;

  /// `component.button.secondary.border`.
  Color get buttonSecondaryBorder => BerryComponent.buttonSecondaryBorder;

  /// `component.button.secondary.height`.
  double get buttonSecondaryHeight => BerryComponent.buttonSecondaryHeight;

  /// `component.button.secondary.radius`.
  double get buttonSecondaryRadius => BerryComponent.buttonSecondaryRadius;

  /// `component.button.secondary.padding-x`.
  double get buttonSecondaryPaddingX => BerryComponent.buttonSecondaryPaddingX;

  /// `component.button.ghost.bg-hover`.
  Color get buttonGhostBgHover => BerryComponent.buttonGhostBgHover;

  /// `component.button.ghost.text`.
  Color get buttonGhostText => BerryComponent.buttonGhostText;

  /// `component.button.ghost.radius`.
  double get buttonGhostRadius => BerryComponent.buttonGhostRadius;

  /// `component.button.destructive.bg`.
  Color get buttonDestructiveBg => BerryComponent.buttonDestructiveBg;

  /// `component.button.destructive.text`.
  Color get buttonDestructiveText => BerryComponent.buttonDestructiveText;

  /// `component.input.bg`.
  Color get inputBg => BerryComponent.inputBg;

  /// `component.input.bg-focus`.
  Color get inputBgFocus => BerryComponent.inputBgFocus;

  /// `component.input.border`.
  Color get inputBorder => BerryComponent.inputBorder;

  /// `component.input.border-focus`.
  Color get inputBorderFocus => BerryComponent.inputBorderFocus;

  /// `component.input.placeholder`.
  Color get inputPlaceholder => BerryComponent.inputPlaceholder;

  /// `component.input.height`.
  double get inputHeight => BerryComponent.inputHeight;

  /// `component.input.radius`.
  double get inputRadius => BerryComponent.inputRadius;

  /// `component.focus-ring.color`.
  Color get focusRingColor => BerryComponent.focusRingColor;

  /// `component.focus-ring.width`.
  double get focusRingWidth => BerryComponent.focusRingWidth;

  /// `component.focus-ring.offset`.
  double get focusRingOffset => BerryComponent.focusRingOffset;

  /// `component.table-row.bg-hover`.
  Color get tableRowBgHover => BerryComponent.tableRowBgHover;

  /// `component.table-row.bg-selected`.
  Color get tableRowBgSelected => BerryComponent.tableRowBgSelected;

  /// `component.table-row.divider`.
  Color get tableRowDivider => BerryComponent.tableRowDivider;

  /// `component.table-row.height-comfortable`.
  double get tableRowHeightComfortable => BerryComponent.tableRowHeightComfortable;

  /// `component.table-row.height-compact`.
  double get tableRowHeightCompact => BerryComponent.tableRowHeightCompact;

  /// `component.player.progress-track`.
  Color get playerProgressTrack => BerryComponent.playerProgressTrack;

  /// `component.player.progress-fill`.
  Color get playerProgressFill => BerryComponent.playerProgressFill;

  /// `component.player.progress-buffer`.
  Color get playerProgressBuffer => BerryComponent.playerProgressBuffer;

  /// `component.player.waveform-fill`.
  Color get playerWaveformFill => BerryComponent.playerWaveformFill;

  /// `component.player.waveform-played`.
  Color get playerWaveformPlayed => BerryComponent.playerWaveformPlayed;

  /// `component.upload.dropzone-bg`.
  Color get uploadDropzoneBg => BerryComponent.uploadDropzoneBg;

  /// `component.upload.dropzone-border`.
  Color get uploadDropzoneBorder => BerryComponent.uploadDropzoneBorder;

  /// `component.upload.progress-fill`.
  Color get uploadProgressFill => BerryComponent.uploadProgressFill;

  /// `component.upload.progress-success`.
  Color get uploadProgressSuccess => BerryComponent.uploadProgressSuccess;

  /// `component.upload.progress-error`.
  Color get uploadProgressError => BerryComponent.uploadProgressError;

  /// `component.badge.bg`.
  Color get badgeBg => BerryComponent.badgeBg;

  /// `component.badge.text`.
  Color get badgeText => BerryComponent.badgeText;

  /// `component.badge.radius`.
  double get badgeRadius => BerryComponent.badgeRadius;

  /// `component.badge.height`.
  double get badgeHeight => BerryComponent.badgeHeight;

  /// `component.badge.padding-x`.
  double get badgePaddingX => BerryComponent.badgePaddingX;

  /// `platform.desktop.density`.
  String get desktopDensity => BerryPlatform.desktopDensity;

  /// `platform.desktop.scrollbar`.
  String get desktopScrollbar => BerryPlatform.desktopScrollbar;

  /// `platform.desktop.navigation`.
  String get desktopNavigation => BerryPlatform.desktopNavigation;

  /// `platform.mobile.density`.
  String get mobileDensity => BerryPlatform.mobileDensity;

  /// `platform.mobile.navigation`.
  String get mobileNavigation => BerryPlatform.mobileNavigation;

  /// `platform.mobile.min-target`.
  double get mobileMinTarget => BerryPlatform.mobileMinTarget;
}

/// Convenience accessor used by every widget in this package.
extension BerryTokensContext on BuildContext {
  /// Design tokens for the current theme.
  BerryTokens get tokens => Theme.of(this).extension<BerryTokens>()!;
}
