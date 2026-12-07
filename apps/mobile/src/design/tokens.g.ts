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
// Dimensions are dp and durations are milliseconds, the units React Native uses.

export const tokenVersion = "1.2.0";
export const themeName = "berry-dark";

/** `color` tokens. */
export const color = {
  base: {
    black: "#000000",
    white: "#FFFFFF"
  },
  surface: {
    canvas: "#0B0A0E",
    sunken: "#07060A",
    default: "#141219",
    raised: "#1B1822",
    overlay: "#241F2D",
    selected: "#2A1724"
  },
  border: {
    subtle: "#2A2433",
    strong: "#3A3245",
    control: "#665C74",
    inverse: "rgba(255, 255, 255, 0.12)"
  },
  text: {
    primary: "#F5F2F8",
    secondary: "#B0A7BC",
    tertiary: "#8B8297",
    disabled: "#564E62",
    inverse: "#0B0A0E",
    onAccent: "#1A0510"
  },
  accent: {
    berry: {
      "300": "#FF9BC0",
      "400": "#FF6FA5",
      "500": "#F0478B",
      "600": "#C9276B",
      "700": "#97154E"
    },
    violet: {
      "300": "#C7B6FE",
      "400": "#A78BFA",
      "500": "#8B6CF0",
      "600": "#6D4FD1"
    },
    teal: {
      "400": "#5EEAD4",
      "500": "#2ED3C6"
    }
  },
  semantic: {
    success: "#3DDC97",
    warning: "#FFB020",
    danger: "#FF5C5C",
    info: "#57B8FF"
  },
  artwork: {
    "1": "#2E2733",
    "2": "#263A38",
    "3": "#3A2B3A",
    "4": "#2B3444",
    "5": "#3B3227",
    "6": "#33263C"
  },
  status: {
    online: "#3DDC97",
    offline: "#7C7389",
    syncing: "#57B8FF",
    error: "#FF5C5C"
  },
  scrim: {
    modal: "rgba(7, 6, 10, 0.72)",
    player: "rgba(7, 6, 10, 0.56)"
  }
} as const;

/** `font` tokens. */
export const font = {
  sans: ["Bricolage Grotesque", "Inter", "system-ui", "-apple-system", "Segoe UI", "Roboto", "sans-serif"],
  numeric: ["JetBrains Mono", "SFMono-Regular", "Roboto Mono", "monospace"]
} as const;

/** `space` tokens. */
export const space = {
  "0": 0,
  "1": 4,
  "2": 8,
  "3": 12,
  "4": 16,
  "5": 20,
  "6": 24,
  "8": 32,
  "10": 40,
  "12": 48,
  "16": 64,
  "20": 80,
  px: 1,
  half: 2
} as const;

/** `radius` tokens. */
export const radius = {
  xs: 4,
  sm: 6,
  md: 10,
  lg: 14,
  xl: 20,
  pill: 999
} as const;

/** `border-width` tokens. */
export const borderWidth = {
  hairline: 1,
  focus: 2
} as const;

/** `shadow` tokens. */
export const shadow = {
  "1": "0 1px 2px rgba(0, 0, 0, 0.40)",
  "2": "0 4px 16px rgba(0, 0, 0, 0.45)",
  "3": "0 12px 40px rgba(0, 0, 0, 0.55)"
} as const;

/** `motion` tokens. */
export const motion = {
  duration: {
    instant: 80,
    fast: 140,
    base: 220,
    slow: 320
  },
  easing: {
    standard: [0.2, 0, 0, 1],
    decelerate: [0, 0, 0, 1],
    accelerate: [0.3, 0, 1, 1],
    emphasized: [0.2, 0, 0, 1]
  },
  reducedMotion: {
    override: 0
  }
} as const;

/** `opacity` tokens. */
export const opacity = {
  disabled: 0.38,
  muted: 0.64,
  inactive: 0.4,
  placeholder: 0.6,
  hoverScrim: 0.08,
  pressedScrim: 0.16
} as const;

/** `z` tokens. */
export const z = {
  base: 0,
  stickyHeader: 10,
  playerBar: 20,
  drawer: 30,
  modal: 40,
  toast: 50,
  tooltip: 60
} as const;

/** `size` tokens. */
export const size = {
  icon: {
    sm: 16,
    md: 20,
    lg: 24,
    xl: 32
  },
  control: {
    sm: 28,
    md: 36,
    lg: 44,
    xl: 56
  },
  touchTargetMin: 48,
  artwork: {
    thumb: 40,
    row: 56,
    card: 168,
    detail: 240
  }
} as const;

/** `layout` tokens. */
export const layout = {
  desktop: {
    sidebarWidth: 248,
    sidebarWidthCollapsed: 72,
    playerBarHeight: 88,
    topbarHeight: 56,
    contentMaxWidth: 1440,
    contentGutter: 32,
    rowHeightComfortable: 48,
    rowHeightCompact: 36,
    queuePanelWidth: 360,
    modalMaxWidth: 560
  },
  mobile: {
    appbarHeight: 56,
    miniPlayerHeight: 64,
    bottomNavHeight: 72,
    sheetHandleWidth: 36,
    sheetHandleHeight: 4,
    screenGutter: 16,
    rowHeight: 64
  }
} as const;

/** `component` tokens. */
export const component = {
  button: {
    primary: {
      bg: "#F0478B",
      bgHover: "#FF6FA5",
      bgPressed: "#EB6698",
      text: "#1A0510",
      height: 36,
      radius: 999,
      paddingX: 16
    },
    secondary: {
      bg: "transparent",
      bgHover: "#1B1822",
      text: "#F5F2F8",
      border: "#3A3245",
      height: 36,
      radius: 999,
      paddingX: 16
    },
    ghost: {
      bgHover: "#1B1822",
      text: "#B0A7BC",
      radius: 6
    },
    destructive: {
      bg: "#FF5C5C",
      text: "#0B0A0E"
    }
  },
  input: {
    bg: "#141219",
    bgFocus: "#241F2D",
    border: "#665C74",
    borderFocus: "#FF6FA5",
    placeholder: "#8B8297",
    height: 36,
    radius: 6
  },
  focusRing: {
    color: "#FF6FA5",
    width: 2,
    offset: 2
  },
  tableRow: {
    bgHover: "#1B1822",
    bgSelected: "#2A1724",
    divider: "#2A2433",
    heightComfortable: 48,
    heightCompact: 36
  },
  player: {
    progressTrack: "#3A3245",
    progressFill: "#F0478B",
    progressBuffer: "#3A3245",
    waveformFill: "#2ED3C6",
    waveformPlayed: "#F0478B",
    waveformBarMinWidth: 2,
    waveformBarMaxWidth: 6,
    waveformBarMinHeight: 2,
    waveformBarMaxHeight: 28
  },
  progress: {
    trackHeight: 4
  },
  upload: {
    dropzoneBg: "rgba(240, 71, 139, 0.06)",
    dropzoneBorder: "#C9276B",
    progressFill: "#8B6CF0",
    progressSuccess: "#3DDC97",
    progressError: "#FF5C5C"
  },
  badge: {
    bg: "#241F2D",
    text: "#B0A7BC",
    radius: 999,
    height: 20,
    paddingX: 8
  },
  skeleton: {
    titleWidth: 160,
    titleHeight: 12,
    metaWidth: 96,
    metaHeight: 8
  }
} as const;

/** `platform` tokens. */
export const platform = {
  desktop: {
    density: "comfortable | compact",
    scrollbar: "thin, themed, always visible on hover",
    navigation: "persistent left sidebar + bottom player bar"
  },
  mobile: {
    density: "comfortable",
    navigation: "bottom nav (4 tabs) + mini player + full-screen sheet",
    minTarget: 48
  }
} as const;

/** Type composites, resolved to React Native units. */
export const typography = {
  displayLg: { fontFamily: "sans", fontSize: 40, lineHeight: 44, fontWeight: "700", letterSpacing: -0.8 },
  displayMd: { fontFamily: "sans", fontSize: 32, lineHeight: 36, fontWeight: "700", letterSpacing: -0.64 },
  titleLg: { fontFamily: "sans", fontSize: 20, lineHeight: 28, fontWeight: "600", letterSpacing: -0.2 },
  titleMd: { fontFamily: "sans", fontSize: 17, lineHeight: 24, fontWeight: "600", letterSpacing: -0.17 },
  titleSm: { fontFamily: "sans", fontSize: 15, lineHeight: 20, fontWeight: "600", letterSpacing: 0 },
  bodyLg: { fontFamily: "sans", fontSize: 15, lineHeight: 22, fontWeight: "400", letterSpacing: 0 },
  bodyMd: { fontFamily: "sans", fontSize: 14, lineHeight: 20, fontWeight: "400", letterSpacing: 0 },
  bodySm: { fontFamily: "sans", fontSize: 13, lineHeight: 18, fontWeight: "400", letterSpacing: 0 },
  labelMd: { fontFamily: "sans", fontSize: 13, lineHeight: 16, fontWeight: "500", letterSpacing: 0 },
  labelXs: { fontFamily: "sans", fontSize: 11, lineHeight: 14, fontWeight: "600", letterSpacing: 0.66, textCase: "uppercase" },
  numericMd: { fontFamily: "numeric", fontSize: 13, lineHeight: 18, fontWeight: "400", letterSpacing: 0, tabular: true },
} as const;

export type Typography = typeof typography;
export type TypographyName = keyof Typography;
