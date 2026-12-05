# BerryDisco — Design System

> Status: **Accepted draft** (M0) · Scope: M0–M4 · Normative source: [`tokens.json`](tokens.json).
> This file explains **how to implement** the tokens; it never invents values. When this document
> and `tokens.json` disagree, `tokens.json` wins and this file is the bug.
> Rationale for the token pipeline: [`../docs/adr/0009-design-token-pipeline.md`](../docs/adr/0009-design-token-pipeline.md).
> UX intent and flows: [`DESIGN.md`](DESIGN.md).

Audience: whoever writes the first component, in React (Electron renderer) or Flutter
(Android). Everything below is enforceable — if a rule cannot be checked in review or lint, it
does not belong here.

---

## 1. Token architecture

### 1.1 Pipeline

```
design/tokens.json  (DTCG, normative, hand-edited)
        │  pnpm --filter @berrydisco/design-tokens build
        ├──► packages/design-tokens/dist/tokens.css   :root { --color-surface-raised: #1B1822; … }
        └──► packages/design-tokens/dist/tokens.g.dart const BerryTokens (ThemeExtension)
```

- The build **resolves** DTCG aliases (`{color.accent.berry.500}`) at generation time. Generated
  CSS never contains `var(--x)` chains and Dart never contains `ref` lookups at runtime.
- Generated files are **build output**. Editing `dist/tokens.css` or `tokens.g.dart` by hand is a
  review reject; the fix goes into `tokens.json` plus a rebuild.
- One theme only (`berry-dark`). The surface ramp is named semantically so a light theme can be
  added in M3 by adding `$themes` entries, not by renaming tokens.
- Adding a value is additive and needs no ADR. **Removing or renaming** a token needs an ADR and a
  codemod, because both client stacks ship independently.
- Current version: **1.1.0** (2026-12-05). The contrast remediation in §2.4 is shipped, not
  pending; a client built against 1.0.0 must rebuild to inherit it.

### 1.2 Naming

| Layer | Rule | Example |
| --- | --- | --- |
| DTCG path | lowercase, kebab, dot-separated, most-general first | `component.button.primary.bg-hover` |
| CSS custom property | `--` + path with dots → dashes | `--component-button-primary-bg-hover` |
| Dart (ThemeExtension) | camelCase, nested classes mirror the path | `context.berry.component.button.primary.bgHover` |
| Flutter shorthand | frequently used groups get a getter | `context.berry.color.textSecondary` |

Property names describe **role, not appearance**: `text.secondary`, not `text.grey`. A token may
never be named after a screen (`player-bg`) or a component's private opinion (`card-shadow-2`).

### 1.3 Primitive vs semantic — the only rule that matters

Three tiers:

1. **Primitive** — `color.accent.berry.500`, `space.4`, `radius.md`, `motion.duration.fast`. Raw
   values with no opinion about usage.
2. **Semantic** — `color.text.secondary`, `color.border.strong`, `color.surface.overlay`. They
   answer *what it means*, and they are what screens use.
3. **Component** — `component.button.primary.bg`, `component.upload.progress-fill`. They answer
   *where it goes*, and they are what a component implementation uses.

**Components never reference primitives.** `backgroundColor: var(--color-accent-berry-500)` inside
a Button is a bug; it must be `var(--component-button-primary-bg)`. Screens never reference
component tokens — a screen places components, it does not paint them.

A component token may alias a semantic token, and a semantic token may alias a primitive. A
component token may **not** alias another component's token: that couples two components and
makes the next redesign a refactor instead of a token edit.

### 1.4 What may be hard-coded

Nothing visual. The complete allow-list:

| Allowed literal | Where | Why |
| --- | --- | --- |
| `0` | any property | it is the absence of a value |
| `100%`, `100dvh`, `1fr`, `auto`, `calc()` over tokens | layout | layout math, not design values |
| `1px` | **only** via `var(--border-width-hairline)` | borders are tokens; the hairline is a token too |
| `2px` | **only** via `var(--border-width-focus)` | focus ring width |
| `rgba()` | **never** in component code | scrims, tints and selected-row backgrounds are tokens (`color.scrim.*`, `component.table-row.bg-selected`) |

Enforcement: stylelint (`declaration-property-value-disallowed-list` for hex/rgb/hsl outside
`tokens.css`, plus a unitless-length rule) on the desktop; a `custom_lint` rule
`avoid_hardcoded_design_values` on Flutter. CI fails on a new literal. Escape hatches are not
offered; if a value is missing, add a token.

---

## 2. Colour

### 2.1 Ramp semantics

| Token group | Use it for | Never for |
| --- | --- | --- |
| `surface.canvas` | app background, route background | cards, panels (they need separation) |
| `surface.sunken` | player bar, inset wells | anything that must look clickable |
| `surface.default` | sidebar, cards, inputs, table body | modals |
| `surface.raised` | hovered rows, menus, popovers, selected nav item | page background |
| `surface.overlay` | modals, sheets, focused inputs, chips | large areas (it reads as a floating layer) |
| `surface.selected` | selected table/list rows | hover state, page background |
| `border.subtle` | 1 px separators, table dividers, card outlines | focus indication |
| `border.strong` | table header rule, grouped control edges, emphatic separators | input outlines (use `border.control`), decorative flourishes |
| `border.control` | input and control outlines — 3.15:1 on canvas | separators (too loud), emphasis |
| `text.primary` | titles, row labels, values | long-form prose on `overlay` at 11 px |
| `text.secondary` | metadata, artist lines, helper text, nav labels at rest | the only copy of a critical value |
| `text.tertiary` | non-essential duplicates, codes, placeholders (5.39:1 on canvas) | labels, actions, anything the user acts on, anything on `surface.overlay` |
| `text.disabled` | disabled labels and icons only | "unavailable" messaging — that needs words |
| `text.on-accent` | text/icons on berry.500 fills | text on dark surfaces |
| `accent.berry.300` | monogram on the brand gradient, text on berry-tinted rows | large text blocks |
| `accent.berry.400` | hover fill, focus ring, link text, hovered icon | resting body text |
| `accent.berry.500` | primary fill, playhead, active nav rule, selected underline | body text on `raised` |
| `accent.berry.600` | dropzone border, inset outlines, progress track accent | text, filled buttons with dark labels |
| `accent.berry.700` | pressed inset shadow only | anything the user reads |
| `accent.violet.*` | upload progress, stats series, secondary emphasis | success/error meaning |
| `accent.teal.*` | waveform fill, offline badge, download ring | success (use `semantic.success`) |
| `semantic.*` | status text, status icons, destructive fills | branding, charts series |
| `status.*` | connection state dot + label | general purpose emphasis |
| `scrim.*` | modal and player backdrops | any surface that stays visible |

### 2.2 Forbidden combinations (hard rules)

1. `#FFFFFF` on any berry or violet fill (3.51:1). Use `text.on-accent` (5.57:1).
2. `text.primary` on `accent.berry.500` (3.17:1).
3. `text.on-accent` on `accent.berry.600` (3.71:1). `berry.600` is a primitive for borders and
   insets and is never a fill under text; the pressed button is `#EB6698` (D-02,
   `component.button.primary.bg-pressed`).
4. `text.tertiary` as the only label, placeholder-as-label, any essential text, or any text on
   `surface.overlay` (4.38:1).
5. `semantic.success`/`danger`/`warning` as a background for anything but `text.inverse` text,
   and never as a chart series colour.
6. The brand gradient behind body text, icons, or any surface larger than 240 px.
7. `accent.berry.*` and `semantic.danger` adjacent as the only distinction between "brand" and
   "destructive" — destructive is always a filled `danger` **and** a verb ("Delete 3 tracks").
8. Any colour pair below 3:1 for non-text UI boundaries. `border.control` (2.96:1 against
   `surface.default`) is the one sanctioned case: a persistent visible label identifies the field,
   so the outline is reinforcement. A field without a visible label may not use it.

### 2.3 Contrast table (computed, sRGB)

| Foreground | Background | Ratio | Allowed |
| --- | --- | --- | --- |
| text.primary #F5F2F8 | canvas #0B0A0E | 17.80 | yes |
| text.primary | surface / raised / overlay | 16.76 / 15.78 / 14.47 | yes |
| text.secondary #B0A7BC | canvas / surface / raised / overlay | 8.55 / 8.05 / 7.58 / 6.95 | yes |
| text.tertiary #8B8297 | canvas / surface / raised / selected | 5.39 / 5.08 / 4.78 / 4.60 | yes |
| text.tertiary | overlay #241F2D | 4.38 | no — overlays use `text.secondary` |
| text.on-accent #1A0510 | berry.500 #F0478B | 5.57 | yes |
| text.on-accent | berry.400 / berry.300 | 7.52 / 9.97 | yes |
| text.on-accent | pressed #EB6698 | 6.42 | yes |
| text.on-accent | berry.600 #C9276B | 3.71 | no — berry.600 is never a fill under text |
| #FFFFFF | berry.500 | 3.51 | never |
| text.primary | berry.500 | 3.17 | never |
| berry.500 / berry.400 | canvas | 5.62 / 7.58 | yes (text, icons) |
| berry.600 | canvas | 3.75 | icons and borders only |
| violet.400 / violet.500 | canvas | 7.25 / 5.17 | yes |
| violet.600 | canvas | 3.47 | decoration only |
| teal.500 / teal.400 | canvas | 10.57 / 13.34 | yes |
| success / warning / info | canvas | 11.17 / 10.79 / 9.12 | yes |
| danger #FF5C5C | canvas / overlay | 6.52 / 5.30 | yes |
| text.inverse #0B0A0E | danger | 6.52 | yes |
| focus ring berry.400 | canvas / overlay | 7.58 / 6.16 | yes (needs 3:1) |
| border.strong #3A3245 | surface | 1.52 | separators only, never an input boundary |
| border.control #665C74 | canvas / surface | 3.15 / 2.96 | input outlines, with a persistent label |
| status.offline #7C7389 | raised | 3.89 | icon only, with a text label |
| selected row surface.selected #2A1724 | primary / secondary / tertiary | 15.19 / 7.30 / 4.60 | yes |

### 2.4 Resolved defects (tokens v1.1.0)

D-01, D-02 and D-03 were fixed in `tokens.json` v1.1.0 on 2026-12-05. They are recorded here
because the fix changed three visible colours and anyone diffing an older build deserves the
reason, not just the hex.

| ID | Was | Now | Evidence |
| --- | --- | --- | --- |
| D-01 | `color.text.tertiary` #7C7389 — 4.39 / 4.13 / 3.89 | `#8B8297` | 5.39 / 5.08 / 4.78 / 4.60. 4.38 on `overlay`, so overlays use `text.secondary` for metadata |
| D-02 | `component.button.primary.bg-pressed` = `{color.accent.berry.600}` — 3.71 with `on-accent` | `#EB6698` (berry.400 −8 % black) | 6.42 with `on-accent`; berry.600 stays a primitive for borders and insets |
| D-03 | `color.border.strong` as `component.input.border` — 1.52 on surface | new `color.border.control` `#665C74`, wired into `component.input.border` | 3.15 on canvas / 2.96 on surface; identification is carried by the persistent visible label (8.05:1), per 1.4.11 |

Also in v1.1.0: `component.table-row.bg-selected` no longer carries an `rgba()` literal. It points
at the new `color.surface.selected` `#2A1724` (berry.500 at 10 % flattened over `surface.default`),
so selection cannot composite differently depending on what is underneath it.

Open contrast defects: none. The forbidden combinations in §2.2 remain forbidden — they are rules,
not bugs.

---

## 3. Typography

Families: `font.sans` = **Bricolage Grotesque** (display, 700) then **Inter** (UI, 400–600) then
the system stack. `font.numeric` = **JetBrains Mono** for every number. Both are self-hosted
woff2 in the desktop bundle and packaged in Flutter assets; the HTML mockup uses the documented
system fallback because it must not touch the network.

| Token | Size / line / weight | Tracking | Use |
| --- | --- | --- | --- |
| `display-lg` | 40 / 44 / 700 | −0.02em | Login headline, empty-state hero, one per screen |
| `display-md` | 32 / 36 / 700 | −0.02em | Album and artist titles, stats headline |
| `title-lg` | 20 / 28 / 600 | −0.01em | Screen title (`<h1>`), modal title, Android app bar |
| `title-md` | 17 / 24 / 600 | −0.01em | Section headings, card titles, dialog titles |
| `title-sm` | 15 / 20 / 600 | 0 | Row titles in tables, upload filenames, nav group labels |
| `body-lg` | 15 / 22 / 400 | 0 | Prose, empty-state body, settings descriptions |
| `body-md` | 14 / 20 / 400 | 0 | Default UI text, table cells, menu items |
| `body-sm` | 13 / 18 / 400 | 0 | Metadata, artist lines, helper text, field errors |
| `label-md` | 13 / 16 / 500 | 0 | Buttons, chips, tabs, badges |
| `label-xs` | 11 / 14 / 600 | +0.06em, uppercase | Table column headers, section eyebrows, group labels |
| `numeric-md` | 13 / 18 / 400 mono | 0 | Durations, bitrates, sizes, counts, percentages, timestamps |

**Rules.**

1. **Numbers are mono.** Any value that can change while the user watches — elapsed time,
   remaining time, byte counters, upload %, track count, bitrate, file size, play count — uses
   `numeric-md`. Separators inside a run stay in the same run (`3:42` not `3` + `:` + `42`).
2. Mono is **never** used for prose, labels or titles. A filename in `title-sm` is sans; only its
   size and bitrate next to it are mono.
3. Uppercase exists only via `label-xs`. Applying `text-transform: uppercase` elsewhere is a
   reject; letter-spacing is a token property, not a screen decision.
4. Never go below 11 px. `label-xs` at 11 px is for headers only, never for content.
5. Line height is part of the token; components must not override it. Vertical centring in a
   48 px row is done with flex, not with a line-height change.
6. Truncation: one line with `text-overflow: ellipsis` on rows; two lines maximum on album cards
   (`-webkit-line-clamp: 2`); the full value is always reachable via tooltip or detail panel.
7. Font weight is not an emphasis mechanism on its own — `text.primary` plus `title-*` carries
   hierarchy. Bold body text inside a paragraph is not used, because nothing in this product needs
   an inline emphasis inside prose.

---

## 4. Spacing and density

Base 4 px. Consumers use the scale directly for layout and component padding tokens for control
internals; both resolve to the same numbers.

| Purpose | Comfortable (desktop default) | Compact (desktop option) | Android |
| --- | --- | --- | --- |
| Table row height | 48 (`component.table-row.height-comfortable`) | 36 (`…height-compact`) | 64 |
| Cell padding vertical | `space.3` (12) | `space.2` (8) | `space.3` |
| Cell padding horizontal | `space.4` (16) | `space.3` (12) | `space.4` |
| Gap between icon and label | `space.2` (8) | `space.2` | `space.2` |
| Button padding-x | `space.4` (16) | `space.3` (12) | `space.4` |
| Card padding | `space.4` (16) | `space.3` | `space.4` |
| Panel / drawer padding | `space.6` (24) | `space.4` (16) | `space.4` |
| Section gap | `space.6` (24) | `space.4` | `space.5` (20) |
| Page gutter | `space.8` (32) | `space.6` (24) | `space.4` (16) |
| Artwork in a row | `size.artwork.thumb` (40) | hidden (row is 36, artwork 40 does not fit) | `size.artwork.row` (56) |

Compact mode is a desktop preference (`Settings → Appearance → Density`), applied per window,
persisted per user. It hides the artwork column and the genre/added columns; it never shrinks a
touch target below 28 px, and the player bar stays 88 px.

`space.0`, `space.px` and `space.20` exist for edge alignment and page gutters on large screens;
`space.5` (20) is reserved for Android section rhythm. Nothing in between, ever — 18 px and 22 px
gaps are how a design system stops being one.

---

## 5. Elevation and the surface ramp

In a near-black UI, a shadow against `#0B0A0E` is invisible; **separation comes from the ramp and
from hairlines**, and shadows only describe how far a temporary layer floats.

| Layer | Surface | Separator | Shadow |
| --- | --- | --- | --- |
| Canvas / route | `surface.canvas` | — | none |
| Sidebar, card, table body | `surface.default` | 1 px `border.subtle` | none |
| Hovered row, menu, popover, active nav | `surface.raised` | 1 px `border.subtle` (menus) | 1 (menus, tooltips) |
| Modal, sheet, focused input, chip | `surface.overlay` | 1 px `border.subtle` | 2 (drawer, popover), 3 (modal, sheet) |
| Player bar (docked) | `surface.sunken` | 1 px top `border.subtle` | none — it is structure, not a layer |

Rules: one `glow-accent` per screen maximum (the primary play control of a detail header or now
playing); never shadow a table row, never shadow two adjacent cards, never animate a shadow;
modal and drawer always pair shadow with a scrim (`color.scrim.modal`); z-index comes from
`z.*` only, and no component invents a value between two layers.

---

## 6. Motion

| Token | Value | Use |
| --- | --- | --- |
| `duration.instant` | 80 ms | colour on hover/press, icon swap, focus ring appear |
| `duration.fast` | 140 ms | menu, tooltip, row reveal, toast enter, chip select |
| `duration.base` | 220 ms | drawer, sheet, panel, route change, queue reorder |
| `duration.slow` | 320 ms | now-playing expand/collapse, artwork crossfade |
| `easing.standard` | cubic-bezier(0.2, 0, 0, 1) | transform, size, route |
| `easing.decelerate` | cubic-bezier(0, 0, 0, 1) | enter (drawer, sheet, toast) |
| `easing.accelerate` | cubic-bezier(0.3, 0, 1, 1) | exit (dismiss, collapse) |
| `easing.emphasized` | cubic-bezier(0.2, 0, 0, 1) | now-playing expand only |

**Allowed transitions:** colour/opacity ≤ `instant`, transforms ≤ `fast`/`base`, overlay
enter/exit with `decelerate`/`accelerate`, artwork crossfade with `slow`, playing-indicator bars
(loop, ≤ 1.2 s, `linear`), skeleton shimmer (loop, `linear`, 1.2 s cycle).

**Banned:** parallax; spring or bounce physics on any transport control; animating `width`,
`height`, `top` or `box-shadow` (use transform/opacity); auto-playing marquees; staggered list
entrances longer than 120 ms total; easing on a progress bar (its position is data — `linear`,
driven by bytes or time); hover scale on anything larger than an album artwork (and there, ≤ 1.02);
animating a table row's height when it is added or removed.

**Reduced motion:** when `prefers-reduced-motion: reduce` or `MediaQuery.disableAnimations` is
set, every duration resolves to `motion.reduced-motion.override` (0 ms): sheets appear, crossfades
become cuts, skeletons render as static blocks with a `Loading…` label, hover scale is removed,
the playing indicator becomes a static glyph. Scrolling still works, progress still advances —
motion that *is* the information survives as a position update.

---

## 7. Component specs

Every component below is token-only, has all listed states on both platforms, and ships with the
"done" checklist in §11. Sizes are CSS px on desktop and dp on Android; the Flutter mapping is in
§8.

### 7.1 Button

Anatomy: optional leading icon (20) · label (`label-md`) · optional trailing icon. Gap `space.2`.
Height `component.button.primary.height` (36 desktop, 44 Android/primary CTA), padding-x 16,
radius `pill`.

| Variant | Rest | Hover | Pressed | Disabled |
| --- | --- | --- | --- | --- |
| Primary | berry.500 bg + on-accent | berry.400 bg | `component.button.primary.bg-pressed` #EB6698 (6.42:1) | 38 % opacity, no events |
| Secondary | transparent, 1 px border.strong, text.primary | raised bg | raised + 1 px berry.400 border | 38 % opacity |
| Ghost | transparent, text.secondary | raised bg | raised + text.primary | 38 % opacity |
| Destructive | danger bg + text.inverse | danger + hover scrim | danger + pressed scrim | 38 % opacity, never a disabled destructive as the only option |

States also include **loading**: 16 px spinner replacing the leading icon, label retained,
`aria-busy="true"`, width frozen to prevent layout shift.
Do: one primary button per region; label is verb + object ("Import 4 files").
Don't: use primary for Cancel; disable a button to hide a validation error (explain the error
instead); use white text on a berry fill.

### 7.2 Input / Search

Anatomy: optional 20 px leading icon · `<input>` · optional clear button (16 px, appears with a
value) · optional trailing affordance (e.g. unit, `kbps`). Height 36 desktop / 44 Android,
radius `sm` (6), bg `surface.default`, border `border.control`; focus: bg `surface.overlay`, border
`berry.400`, plus the focus ring. Placeholder `text.tertiary`, `body-md`.

States: rest, hover (border.control + 8 % white scrim), focus, filled, disabled, invalid (danger
border + `body-sm` danger message below, with an icon), read-only (no border, `numeric-md`).

Search is the same control with: `/` focus shortcut (desktop), 200 ms debounce, results count
announced politely, `Esc` clears then blurs, and a "No results for “…”" inline state.
Do: always render a visible `<label>` (or `aria-label` for the search field in a topbar where the
placeholder plus icon is unambiguous). Don't: use placeholder as the label; use a 1 px focus
outline only (needs the 2 px ring); submit on every keystroke.

### 7.3 IconButton

Anatomy: button with a single 20 px icon. Visual box 36×36 desktop (28 for in-row actions), hit
area 48×48 on Android via padding. Radius `sm`. Variants: ghost (default), secondary, destructive
ghost.
States: rest (text.secondary), hover (raised bg + text.primary), focus-visible (ring),
pressed (pressed scrim), disabled, selected (`aria-pressed`: berry.400 icon + berry-tinted bg).
Do: require `aria-label` and a 500 ms hover tooltip on desktop. Don't: use an icon button for a
primary action; stack more than three in a row without grouping; invent an icon for a concept
that has a label elsewhere.

### 7.4 Sidebar nav item

Anatomy: 20 px icon · label (`body-md`) · optional count badge (`numeric-md`, right-aligned).
Height 36, padding-x 12, radius `sm`, full-bleed within the 12 px sidebar padding.
States: rest (text.secondary icon + label), hover (raised bg, text.primary), active (raised bg,
text.primary, 3 px berry.500 leading rule inset 4 px, icon berry.400), focus-visible ring,
disabled (M3/M4 destinations are **not** disabled — they are labelled with a milestone chip).
Do: group with `label-xs` headers ("Browse", "Playlists"); keep order stable across releases.
Don't: use an active pill that changes the item's width; hide labels at ≥ 1024 px (collapse to 72 px
moves labels into tooltips, it does not remove the icon's meaning).

### 7.5 Track table row

Anatomy: index or playing indicator (32 wide, `numeric-md` tertiary) · artwork 40 (`radius.xs`) ·
title (`title-sm`, primary) over artist (`body-sm`, secondary) · album (`body-md`, secondary,
truncated) · genre (badge-less `body-sm` tertiary) · format (`numeric-md`, e.g. `FLAC 24/96`) ·
bitrate (`numeric-md`) · duration (`numeric-md`, right-aligned) · row actions on hover/focus
(Add to queue, More).
Height 48 comfortable / 36 compact. Divider 1 px `border.subtle` between rows only (not above the
first). Hover `raised`; selected `surface.selected` #2A1724 + 2 px berry.500 inline-start rule + `aria-selected`;
playing: 3-bar indicator + berry.500 title, text stays primary elsewhere.
Keyboard: roving tabindex, `↑/↓`, `Home/End`, `Enter` play, `Shift+Enter` play next,
`Ctrl/Cmd+Enter` queue. On Android the same data becomes a 64 dp row with 56 dp artwork.
Do: keep duration right-aligned in a fixed-width mono column. Don't: colour a row by file format;
animate the playing indicator on a reduced-motion device; use `:hover` to reveal the only path to
"remove".

### 7.6 Album card

Anatomy: artwork 168×168 (`radius.md`, 1:1, no baked border) · title (`title-sm`, 2 lines max) ·
artist (`body-sm`, secondary) · optional year/count (`numeric-md`, tertiary) · play affordance
(44 px circle, berry.500, on-accent icon) bottom-right, overlapping the artwork by 12 px.
Grid gap 16/24, card width fluid between 168 and 200, artwork scales with the column.
States: rest, hover (artwork scale 1.02 + play affordance visible; disabled under reduced motion),
focus-within (ring on the whole card, play affordance visible), selected (2 px berry.400 outline),
loading (skeleton block, same aspect).
Do: make the whole card one link, with the play button as a nested button (`stopPropagation`).
Don't: hide the play affordance on touch; crop the artwork to a circle; overlay text on artwork.

### 7.7 Badge / chip

Badge (read-only status): height 20, radius `pill`, padding-x 8, `label-md`, bg `surface.overlay`,
text `text.secondary`. Semantic variants add a 6 px dot or a 14 px icon and use the semantic text
colour on the same neutral background — never a filled red/green pill.
Tones: neutral, success, warning, danger, info, berry (active filter), teal (offline).
Chip (interactive filter): height 28 desktop / 32 Android, radius `pill`, border `border.strong`,
text `text.secondary`; selected: `surface.overlay` bg, 1 px berry.400 border, text primary, leading
check icon.
Do: pair every colour with a word ("Needs review", "Offline", "Duplicate"). Don't: use a badge as
a button; use `label-xs` (uppercase) inside a badge; encode a number's meaning by hue (lossless is
a neutral badge with mono text).

### 7.8 Progress bar and waveform seek

Progress bar: 4 px track (`border.strong`, radius pill), fill berry.500 for playback, violet.500
for uploads, success/danger on completion/failure. Never a gradient. Always accompanied by a
`numeric-md` percentage or byte pair, except on the player seek bar where the times carry it.
Indeterminate: a 30 % bar translating with `duration.base` `linear`, `aria-valuetext="Processing"`.

Waveform seek (now playing; M4 gets real peaks): bar width 3, gap 2, min height 2, played
`berry.500`, unplayed `teal.500` at 40 % opacity. The waveform is `aria-hidden` decoration drawn
*inside* a 44 px-high range input; keyboard and screen-reader behaviour come from the range, and
the drawn bars never imply peak accuracy until audio analysis lands.
Do: keep the hit area 44 px high even when the visual is 4 px. Don't: animate the fill with an
easing curve; use red for buffering (use `border.strong`); make the waveform the only seek target.

### 7.9 Upload row

Anatomy: 40 px file/artwork tile or format icon · filename (`title-sm`, truncated, full value in
tooltip) · meta line (`numeric-md` 11–13: `FLAC · 34.2 MB` then `182.4 MB / 412.8 MB · 44 %`) ·
state chip · progress bar (violet) · actions (pause/resume, retry, remove) · duplicate link.
Height 72 desktop, 80 Android (touch actions).
States: `queued`, `hashing`, `uploading`, `paused`, `waiting for Wi-Fi` (Android), `retrying`
("Connection lost. Retrying in 8 s"), `processing` (indeterminate, "Reading tags"), `done`
(success check + Open), `failed` (danger text + reason + Retry/Remove), `duplicate` (neutral
"Already in library" + Open), `cancelled`.
Do: keep failed rows until dismissed; show bytes *and* percent; keep the filename visible while
processing. Don't: red-fill the row; auto-dismiss a done row in under 4 s; use a per-file modal;
animate progress with easing.

### 7.10 Toast

Anatomy: 20 px icon · message (`body-md`, max 2 lines) · optional action (text button) · dismiss.
Position: desktop bottom-left, 24 px above the player bar, 16 px from the edge; Android above the
mini player, full width minus 16 px gutters. Surface `overlay`, 1 px `border.subtle`, shadow 2,
radius `md`, padding `space.3 space.4`, z `toast`.
Timing: 6 s default, 8 s with an action, **errors persist** until dismissed. Max one visible,
queued behind it, 3 s minimum between.
A11y: `role="status"`, `aria-live="polite"`; destructive confirmations never live only here.
Do: offer Undo for reversible actions (remove download, clear queue, metadata save).
Don't: toast an error that needs a decision; toast upload progress (the drawer owns it); stack them.

### 7.11 Modal and bottom sheet

Modal (desktop): max-width 560, padding `space.6`, radius `lg`, surface `overlay`, border
`border.subtle`, shadow 3, scrim `color.scrim.modal`. Title `title-lg`, body `body-md`, actions
right-aligned (safe on the left, destructive on the right). Focus trap, `Esc`, restore focus.
Sheet (Android): full-bleed, top radius `xl`, handle 36×4 `border.strong` centred 12 px below the
top, max height 90 %, drag-to-dismiss only for non-destructive content, safe-area bottom padding.
States: enter `decelerate` 220, exit `accelerate` 140; reduced motion = instant.
Do: one overlay at a time; state the consequence in the body. Don't: nest modals; put a form in a
toast; dismiss a sheet on a scrim tap when it holds unsaved edits.

### 7.12 Empty state

Anatomy: optional 32 px icon or gradient mark · title (`title-md`) · body (`body-lg`, secondary,
max 48 ch) · primary action · optional secondary text link.
States: brand-new (no data ever), filtered-to-nothing (data exists elsewhere), search-no-results
(echoes the query), error-adjacent (server unreachable).
Copy: cause + next step + action. Filtered states always offer "Clear filters".
Do: distinguish "empty" from "you filtered everything out". Don't: use an illustration larger than
120 px; hide the primary action below the fold; use the brand gradient as a full background.

### 7.13 Skeleton loader

Anatomy: blocks with the final layout's radii and heights (`radius.xs` for artwork, `sm` for text
runs), `surface.raised` at 60 % opacity, shimmer 1.2 s linear.
Rules: mirror the real layout (row height, artwork size, column widths); render the number of
items that will fit the viewport; appear only after 400 ms of loading (avoid a flash on fast LAN
responses); announce once with `role="status"` "Loading library", not per block.
Reduced motion: static blocks, no shimmer, plus a visible "Loading…" label.
Do: use skeletons for tables, grids and the player's artwork slot. Don't: use a skeleton for a
button (use the button's own spinner); animate layout properties; show more than one skeleton
pattern on a screen.

### 7.14 Toggle / switch

Anatomy: label (`body-md`, primary) · optional description (`body-sm`, secondary) · switch
(track 36×20, thumb 16, radius pill, on = berry.500 + on-accent? **no** — thumb is `text.primary`,
track is berry.500; off: track `border.strong`, thumb `text.secondary`).
Hit area 48 high on Android; the whole row is tappable on both platforms.
States: on, off, hover (track lightens one step), focus-visible (ring around the track), disabled
(38 %), pending (thumb shows a 12 px spinner while the server call is in flight — Android only,
because writes are online-only).
Do: persist immediately and confirm with no toast; use for settings only.
Don't: use a switch for an action ("Upload"), for a multi-choice, or as a tri-state.

---

## 8. Platform mapping

| Token | CSS custom property | Flutter |
| --- | --- | --- |
| `color.surface.canvas` | `--color-surface-canvas` | `Theme.scaffoldBackgroundColor` |
| `color.surface.default` | `--color-surface-default` | `ColorScheme.surface` |
| `color.surface.raised` | `--color-surface-raised` | `ColorScheme.surfaceContainerHigh` |
| `color.surface.overlay` | `--color-surface-overlay` | `ColorScheme.surfaceContainerHighest` |
| `color.surface.sunken` | `--color-surface-sunken` | `ColorScheme.surfaceContainerLowest` |
| `color.text.primary` | `--color-text-primary` | `ColorScheme.onSurface` |
| `color.text.secondary` | `--color-text-secondary` | `ColorScheme.onSurfaceVariant` |
| `color.accent.berry.500` | `--color-accent-berry-500` | `ColorScheme.primary` |
| `color.text.on-accent` | `--color-text-on-accent` | `ColorScheme.onPrimary` |
| `color.semantic.danger` | `--color-semantic-danger` | `ColorScheme.error` |
| `color.border.subtle` | `--color-border-subtle` | `DividerTheme.color` |
| `color.border.control` | `--color-border-control` | `InputDecorationTheme.enabledBorder` |
| `radius.pill` | `--radius-pill` | `StadiumBorder()` |
| `radius.md` (10) | `--radius-md` | `RoundedRectangleBorder(borderRadius: BorderRadius.circular(10))` |
| `radius.xs` (4) | `--radius-xs` | `ClipRRect(borderRadius: BorderRadius.circular(4))` |
| `space.4` (16) | `--space-4` | `EdgeInsets.all(16)` / `SizedBox(width: 16)` |
| `typography.body-md` | `.t-body-md` (13–15 px block) | `textTheme.bodyMedium` (14/20) |
| `typography.label-xs` | `.t-label-xs` | `textTheme.labelSmall` + `letterSpacing: 0.66` + `TextTransform` helper |
| `typography.numeric-md` | `.t-numeric-md` | `BerryType.numeric` (mono, `fontFeatures: [tabularFigures]`) |
| `shadow.2` | `--shadow-2` | `BoxShadow(color: Colors.black45, blurRadius: 16, offset: Offset(0, 4))` |
| `motion.duration.base` | `--motion-duration-base` | `Duration(milliseconds: 220)` |
| `motion.easing.standard` | `--motion-easing-standard` | `Cubic(0.2, 0, 0, 1)` |
| `size.control.md` (36) | `--size-control-md` | `SizedBox(height: 36)` desktop-equivalent |
| `size.control.lg` (44) | `--size-control-lg` | `minimumSize: Size(64, 44)` |
| `size.touch-target-min` (48) | `--size-touch-target-min` | `MaterialTapTargetSize.padded` + 48 dp wrapper |
| `layout.desktop.sidebar-width` | `--layout-desktop-sidebar-width` | `NavigationRail` width override |
| `z.modal` (40) | `--z-modal` | `showDialog` route (system-managed) |

The Flutter side consumes the generated `BerryTokens extends ThemeExtension<BerryTokens>` and
never hard-codes a `Color`, `EdgeInsets` or `Duration`. Material 3 defaults that conflict
(ripple colour, `surfaceTint`, elevation overlay) are disabled in the theme so the token values
are what renders: `useMaterial3: true` with `surfaceTint: Colors.transparent` and a custom
`InkSparkle`/`InkRipple` colour from `color.text.primary` at `opacity.pressed-scrim`.

---

## 9. Iconography

- **Set:** [Lucide](https://lucide.dev) (ISC/MIT), vendored as SVG source in
  `apps/desktop/src/icons` and `apps/mobile/assets/icons`; no runtime download, no icon font.
- **Grid:** 24×24 viewBox, stroke only (`fill="none"`), `stroke="currentColor"`,
  `stroke-linecap="round"`, `stroke-linejoin="round"`.
- **Stroke:** rendered at 20 px on desktop and Android, the source `stroke-width` is **1.8** in the
  24 viewBox so the painted stroke is 1.5 px (1.8 × 20/24). At 16 px use 2.0; at 24 px use 1.5.
  Never scale a 20 px icon by CSS transform to fake another size.
- **Sizes:** `size.icon.sm` 16 (inline with 11–13 px text), `md` 20 (default: nav, buttons, rows),
  `lg` 24 (Android bottom nav, player transport secondary), `xl` 32 (empty states).
- **Colour:** always `currentColor` from the surrounding text token. An icon never has its own
  colour except the playing indicator, the active nav rule and semantic status icons.
- **Exceptions, and why:** (1) the brand mark is a custom two-shape SVG using
  `gradient.brand`; (2) the play/pause glyph is a filled custom shape — Lucide's stroke triangle
  at 20 px reads light next to a 56 px berry circle; (3) the 3-bar playing indicator is a CSS/Dart
  primitive, not an icon; (4) Android notification and system chrome icons come from Material
  Symbols because the OS renders them itself; (5) the waveform is data, never an icon.
- **Labels:** an icon-only control requires `aria-label` (desktop) / `Semantics(label:)` (Android)
  plus a tooltip on desktop. In the sidebar, icon + label are always both present.

---

## 10. Artwork and assets

| Context | Size | Radius | Notes |
| --- | --- | --- | --- |
| Table row thumb | 40 (`size.artwork.thumb`) | `xs` 4 | square, `object-fit: cover` |
| Player bar / upload row / review card | 56 (`size.artwork.row`) | `sm` 6 | |
| Album card | 168 (`size.artwork.card`) | `md` 10 | grid column, fluid to 200 |
| Album detail header | 240 (`size.artwork.detail`) | `lg` 14 | fixed, does not scale with viewport |
| Now playing (Android) | `min(100vw − 32, 360)` | `lg` 14 | layout-derived, not a token; documented in `DESIGN.md` §9.2 |

The API exposes one cover per track (`GET /tracks/{id}/cover`). Clients decode once, cache the
decoded bitmap, and downscale per target size in memory (plus on disk on Android for offline).
There is no size query parameter and no per-size request — the client owns rendering sizes.

**Fallback artwork:** `gradient.artwork-fallback` (`linear-gradient(150deg, #241F2D, #141219)`) plus
a monogram: first grapheme of the album title, uppercased, `font.sans` 600, sized at 40 % of the
tile, colour `text.secondary`, optically centred. No icon inside the tile.

**Rules:** no text baked into an image; no rounded corners, borders, shadows or overlays baked in
(the client clips and styles); 1:1 only, never cropped to a circle except the (rejected) avatar
case, which does not exist in this product; grayscale/duotone treatments are banned — the artwork
is the user's.

---

## 11. Definition of done for a new component

A component is not merged until all twelve are true.

1. **States:** rest, hover, focus-visible, pressed, disabled, loading (where applicable), empty,
   error — each rendered in Storybook (desktop) / a widget gallery page (Android).
2. **Both platforms:** a React implementation and a Flutter implementation, or a written reason
   why the component is single-platform, approved in review.
3. **Token-only:** no hex, rgb, px length, ms, or shadow literal outside `tokens.css`. The lint
   rule passes with no suppression.
4. **Semantic wiring:** the component reads `component.*` tokens (or `color.text.*` where no
   component token exists), never primitives directly.
5. **Keyboard:** every interactive element is reachable and operable by keyboard, with a visible
   ring that is not clipped by `overflow: hidden`.
6. **Screen reader:** a name, a role, a state; `aria-live` only where a change must be announced;
   no announcement storms from progress ticks.
7. **Contrast:** every text/background pair it can produce is in the §2.3 table and passes, or the
   combination is explicitly forbidden in code (not just in the docs).
8. **Reduced motion:** verified with the OS setting on; nothing disappears when durations are 0.
9. **Zoom/text scale:** verified at 200 % browser zoom (desktop) and 2.0 font scale (Android)
   without clipping or overlap.
10. **Copy:** every string is in `en.json` (`i18n` from day one, `ARCHITECTURE.md` §10) and follows
    `DESIGN.md` §7 — no hard-coded English in the component.
11. **Golden test:** a Flutter golden and a Playwright screenshot of the state matrix, committed,
    with the theme pinned; diffs require an explicit update commit.
12. **Docs:** the component's row in this section is updated if anatomy, sizes or states changed —
    the same PR, because a design system that lags the code is just a colour palette.

---

## 12. Changing the system

- New token: add to `tokens.json`, rebuild, use it. No ADR.
- Rename or remove a token: ADR + codemod + a release note, because two independently shipped
  clients consume it.
- New component: proposal in an issue with the anatomy drawn in ASCII, then the §11 checklist.
- New colour, radius, duration or spacing step: needs a stated use case that the existing scale
  cannot express. "It looked better" is not one; `space.5` is not a rounding error to fix.
- Escape hatches (`platform.*` in `tokens.json`) are for genuine platform differences only, and
  every addition must be justified in this file's §8. There are currently three: desktop density,
  desktop navigation shape, Android navigation shape.
