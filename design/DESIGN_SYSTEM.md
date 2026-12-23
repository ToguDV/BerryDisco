# BerryDisco — Design System

> Status: **Accepted draft** (M0) · Scope: M0–M4 · Normative source: [`tokens.json`](tokens.json).
> This file explains **how to implement** the tokens; it never invents values. When this document
> and `tokens.json` disagree, `tokens.json` wins and this file is the bug.
> Rationale for the token pipeline: [`../docs/adr/0009-design-token-pipeline.md`](../docs/adr/0009-design-token-pipeline.md).
> UX intent and flows: [`DESIGN.md`](DESIGN.md).

Audience: whoever writes a component in the Electron renderer.
Everything below is enforceable — if a rule cannot be checked in review or lint, it does not
belong here.

---

## 1. Token architecture

### 1.1 Pipeline

```
design/tokens.json  (DTCG, normative, hand-edited)
        │  pnpm --filter @berrydisco/design-tokens build
        └──► packages/design-tokens/dist/tokens.css   :root { --color-surface-raised: #1B1822; … }
```

- The build **resolves** DTCG aliases (`{color.accent.berry.500}`) at generation time. Generated
  CSS never contains `var(--x)` chains: every custom property holds a value.
- Generated files are **build output**. Editing `dist/tokens.css` by hand is a review reject; the
  fix goes into `tokens.json` plus a rebuild. The CSS carries dimensions in px, durations in
  milliseconds, and `letterSpacing` resolved from `em`.
- One theme only (`berry-dark`). The surface ramp is named semantically so a light theme can be
  added in M3 by adding `$themes` entries, not by renaming tokens.
- Adding a value is additive and needs no ADR. **Removing or renaming** a token needs an ADR and a
  codemod, because the shipped renderer consumes it.
- Current version: **1.3.0** (2026-12-14). Version 1.3.0 removes `layout.mobile` and
  `platform.mobile` with the Android client ([ADR-0023](../docs/adr/0023-desktop-only-client.md)).
  The restraint policy in `DESIGN.md` §1.1 (R1–R5) removed the `gradient` group and the accent
  shadow token, and added the flat `color.artwork.1–6` palette for cover placeholders. A build
  against 1.1.0 must rebuild. Version 1.3.0 is unchanged by the 2026-12-14 desktop-polish,
  enrichment and import-integrity slice: the filter select, thumbnail play button, pattern
  playlist dialog and enrichment panel reuse existing semantic and component tokens and add no
  token.

### 1.2 Naming

| Layer | Rule | Example |
| --- | --- | --- |
| DTCG path | lowercase, kebab, dot-separated, most-general first | `component.button.primary.bg-hover` |
| CSS custom property | `--` + path with dots → dashes | `--component-button-primary-bg-hover` |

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

Enforcement: review, per AGENTS.md §2.4 and [ADR-0009](../docs/adr/0009-design-token-pipeline.md) — a new
literal is caught in code review, not by a linter. The `pnpm tokens` regeneration diff in
`pnpm verify` proves the generated token artefacts are current, not that renderer CSS carries no
literal.
Escape hatches are not offered; if a value is missing, add a token.

---

## 2. Colour

### 2.1 Ramp semantics

| Token group | Use it for | Never for |
| --- | --- | --- |
| `surface.canvas` | app background, route background | cards, panels (they need separation) |
| `surface.sunken` | player bar, inset wells | anything that must look clickable |
| `surface.default` | sidebar, cards, inputs, table body | modals |
| `surface.raised` | hovered rows, menus, popovers, selected nav item | page background |
| `surface.overlay` | modals, focused inputs, chips | large areas (it reads as a floating layer) |
| `surface.selected` | selected table/list rows | hover state, page background |
| `border.subtle` | 1 px separators, table dividers, card outlines | focus indication |
| `border.strong` | table header rule, grouped control edges, emphatic separators | input outlines (use `border.control`), decorative flourishes |
| `border.control` | input and control outlines — 3.15:1 on canvas | separators (too loud), emphasis |
| `text.primary` | titles, row labels, values | long-form prose on `overlay` at 11 px |
| `text.secondary` | metadata, artist lines, row secondary data, nav labels at rest | the only copy of a critical value |
| `text.tertiary` | non-essential duplicates, codes, placeholders (5.39:1 on canvas) | labels, actions, anything the user acts on, anything on `surface.overlay` |
| `text.disabled` | disabled labels and icons only | "unavailable" messaging — that needs words |
| `text.on-accent` | text/icons on berry.500 fills | text on dark surfaces |
| `accent.berry.300` | text and icons on berry-tinted rows | large text blocks |
| `accent.berry.400` | hover fill, focus ring, link text, hovered icon | resting body text |
| `accent.berry.500` | primary fill, playhead, active nav rule, selected underline | body text on `raised` |
| `accent.berry.600` | dropzone border, inset outlines, progress track accent | text, filled buttons with dark labels |
| `accent.berry.700` | 1 px inset outline on a pressed berry fill | shadows, anything the user reads |
| `accent.violet.*` | upload progress, stats series, secondary emphasis | success/error meaning |
| `accent.teal.*` | waveform fill, download ring | success (use `semantic.success`) |
| `semantic.*` | status text, status icons, destructive fills | branding, charts series |
| `status.*` | defined status colours (reserved; the sidebar connection badge using them was removed, and Settings → Server shows no explicit online/offline dot) | general purpose emphasis |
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
6. Any gradient, coloured shadow, halo, decorative blur, shimmer or pulse — on chrome, badges,
   charts, skeletons or cover placeholders (R3). There is no gradient token and no accent-shadow
   token; a gradient value pasted into a component is a review reject, not a style choice.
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
| status.offline #7C7389 | raised | 3.89 | icon only; no current UI binding (sidebar badge removed) |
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

**v1.2.0 (restraint policy).** The `gradient` group (`gradient.brand`,
`gradient.artwork-fallback`, `gradient.art-*`) and the accent shadow token were **removed**, not
deprecated. `color.artwork.1–6` was added: six flat monogram backgrounds for cover placeholders.
A build that still emits a gradient or an accent shadow is stale and must be regenerated; there is no
fallback path because there is nothing to fall back to.

Open contrast defects: none. The forbidden combinations in §2.2 remain forbidden — they are rules,
not bugs.

### 2.5 No decoration

The following techniques do not exist in this system. A screen that uses one is not done,
however quiet it looks (R3, R4).

| Banned | Why | If you want it, do this instead |
| --- | --- | --- |
| `linear-gradient`, `radial-gradient`, `conic-gradient`, any `background-image` gradient | reads as decoration at 48 px row density | one flat token: `surface.*`, `accent.*`, `color.artwork.*` |
| coloured `box-shadow`, glow, blur halo | elevation is the surface ramp plus a 1 px border | `border.subtle` + the next surface step |
| `filter: blur()` on chrome or as a backdrop | decorative; costs GPU for no information | `surface.overlay` + scrim |
| shimmer / skeleton sweep | a loading state that moves without data | static `surface.raised` block |
| pulsing dot, breathing halo, animated equaliser | implies live data that is not there | a static glyph; let the playing row's colour carry the state |
| sparkle, particle, confetti, animated icon | celebration, not feedback | the state icon, one accent |
| patterned or textured fill (`repeating-linear-gradient`) | cover placeholders are flat by policy | `color.artwork.1–6` |

Real album art is user content and may contain anything. The client never adds a gradient, tint,
blur or overlay on top of it, and never derives a colour from it.

---

## 3. Typography

Families: `font.sans` = **Bricolage Grotesque** (display, 700) then **Inter** (UI, 400–600) then
the system stack. `font.numeric` = **JetBrains Mono** for every number. Both are self-hosted
woff2 in the desktop bundle; the HTML mockup uses the documented
system fallback because it must not touch the network.

| Token | Size / line / weight | Tracking | Use |
| --- | --- | --- | --- |
| `display-lg` | 40 / 44 / 700 | −0.02em | Login headline, empty-state hero, one per screen |
| `display-md` | 32 / 36 / 700 | −0.02em | Album and artist titles, stats headline |
| `title-lg` | 20 / 28 / 600 | −0.01em | Screen title (`<h1>`), modal title |
| `title-md` | 17 / 24 / 600 | −0.01em | Section headings, card titles, dialog titles |
| `title-sm` | 15 / 20 / 600 | 0 | Row titles in tables, upload filenames, nav group labels |
| `body-lg` | 15 / 22 / 400 | 0 | Documentation only — there is no in-app prose (R1) |
| `body-md` | 14 / 20 / 400 | 0 | Default UI text, table cells, menu items |
| `body-sm` | 13 / 18 / 400 | 0 | Metadata, artist lines, field errors |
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
   (`-webkit-line-clamp: 2`); the full value is always reachable in the detail panel or the row's
   own tooltip. A tooltip may carry the truncated value; it never carries an explanation.
7. Font weight is not an emphasis mechanism on its own — `text.primary` plus `title-*` carries
   hierarchy. Bold body text inside a paragraph is not used, because nothing in this product needs
   an inline emphasis inside prose.

---

## 4. Spacing and density

Base 4 px. Consumers use the scale directly for layout and component padding tokens for control
internals; both resolve to the same numbers.

| Purpose | Comfortable (default) | Compact (option) |
| --- | --- | --- |
| Table row height | 48 (`component.table-row.height-comfortable`) | 36 (`…height-compact`) |
| Cell padding vertical | `space.3` (12) | `space.2` (8) |
| Cell padding horizontal | `space.4` (16) | `space.3` (12) |
| Gap between icon and label | `space.2` (8) | `space.2` |
| Button padding-x | `space.4` (16) | `space.3` (12) |
| Card padding | `space.4` (16) | `space.3` |
| Panel / drawer padding | `space.6` (24) | `space.4` (16) |
| Section gap | `space.6` (24) | `space.4` |
| Page gutter | `space.8` (32) | `space.6` (24) |
| Artwork in a row | `size.artwork.thumb` (40) | hidden (row is 36, artwork 40 does not fit) |

Compact mode is a preference (`Settings → Appearance → Density`), applied per window,
persisted per user. It hides the artwork column and the genre/added columns; it never shrinks a
pointer target below 28 px, and the player bar stays 88 px.

`space.0`, `space.px` and `space.20` exist for edge alignment and page gutters on large screens;
`space.5` (20) is the album and artist header padding, the player bar's horizontal inset and the
modal body's padding. Nothing in between, ever — 18 px and 22 px
gaps are how a design system stops being one.

---

## 5. Elevation and the surface ramp

In a near-black UI, a shadow against `#0B0A0E` is invisible; **separation comes from the ramp and
from hairlines**, and shadows only describe how far a temporary layer floats.

| Layer | Surface | Separator | Shadow |
| --- | --- | --- | --- |
| Canvas / route | `surface.canvas` | — | none |
| Sidebar, card, table body | `surface.default` | 1 px `border.subtle` | none |
| Hovered row, active nav | `surface.raised` | — | none — hover is a surface change, not a layer |
| Menu, popover, tooltip | `surface.raised` | 1 px `border.subtle` | 1, and only there |
| Modal, drawer | `surface.overlay` | 1 px `border.subtle` + `color.scrim.modal` | 3 (modal), 2 (drawer) |
| Toast | `surface.overlay` | 1 px `border.subtle` | 2, and only there |
| Focused input, chip, badge | `surface.overlay` | 1 px `border.control` / `border.strong` | none — an inline control is not a layer |
| Player bar (docked) | `surface.sunken` | 1 px top `border.subtle` | none — it is structure, not a layer |

Rules (R3): elevation is the surface ramp plus a 1 px border, and a shadow is only the neutral
`shadow.*` ramp on a true overlay — menu, popover, drawer, modal, toast. **Nothing on the
canvas casts a shadow**: no card, table row, album artwork, button, player bar or halo behind a
play control. The accent shadow token was removed in tokens v1.2.0 and has no replacement; a
coloured shadow is a bug. Never animate a shadow; modal and drawer always pair
shadow with a scrim (`color.scrim.modal`); z-index comes from `z.*` only, and no component invents
a value between two layers.

---

## 6. Motion

| Token | Value | Use |
| --- | --- | --- |
| `duration.instant` | 80 ms | colour on hover/press, icon swap, focus ring appear |
| `duration.fast` | 140 ms | menu, tooltip, row reveal, toast enter, chip select |
| `duration.base` | 220 ms | drawer, panel, modal, route change, queue reorder |
| `duration.slow` | 320 ms | artwork crossfade |
| `easing.standard` | cubic-bezier(0.2, 0, 0, 1) | transform, size, route |
| `easing.decelerate` | cubic-bezier(0, 0, 0, 1) | enter (drawer, modal, toast) |
| `easing.accelerate` | cubic-bezier(0.3, 0, 1, 1) | exit (dismiss, collapse) |
| `easing.emphasized` | cubic-bezier(0.2, 0, 0, 1) | artwork crossfade only |

**Allowed motion:** colour/opacity ≤ `instant`, transforms ≤ `fast`/`base`, overlay enter/exit with
`decelerate`/`accelerate`, artwork crossfade with `slow`, the play/pause glyph swap, and progress
that moves because bytes or time moved (including the indeterminate travel of a loading bar while
a request is in flight). That is the complete list.

**No decorative loop (R3).** Two loops this document used to allow are removed: the playing
indicator is a **static** 3-bar mark and skeletons are **static** blocks with no sweep. Nothing
else may loop — no shimmer, no pulse, no sparkle, no breathing halo, no animated equaliser, no
marquee, no "new" dot. If an element looks alive it must be carrying live data, and it stops when
the data stops. A static spec render of an indeterminate bar is a fixed partial fill, not an
animation.

**Banned:** parallax; spring or bounce physics on any transport control; animating `width`,
`height`, `top` or `box-shadow` (use transform/opacity); auto-playing marquees; staggered list
entrances longer than 120 ms total; easing on a progress bar (its position is data — `linear`,
driven by bytes or time); hover scale on anything larger than an album artwork (and there, ≤ 1.02);
animating a table row's height when it is added or removed.

**Reduced motion:** when `prefers-reduced-motion: reduce` is set, every duration resolves to
`motion.reduced-motion.override` (0 ms): drawers and modals appear, crossfades become cuts, hover
scale is removed, the playing indicator becomes the static glyph it already is.
Skeletons need no special case — they are already static. Scrolling still works, progress still
advances — motion that *is* the information survives as a position update.

---

## 7. Component specs

Every component below is token-only, has every listed state, and ships with the
"done" checklist in §11. Sizes are CSS px; the mapping from a token to a CSS custom property
is in §8.

### 7.1 Button

Anatomy: optional leading icon (20) · label (`label-md`) · optional trailing icon. Gap `space.2`.
Height `component.button.primary.height` (36; the primary CTA of a screen may use `size.control.lg`,
44), padding-x 16, radius `pill`.

| Variant | Rest | Hover | Pressed | Disabled |
| --- | --- | --- | --- | --- |
| Primary | berry.500 bg + on-accent | berry.400 bg | `component.button.primary.bg-pressed` #EB6698 (6.42:1) | 38 % opacity, no events |
| Secondary | transparent, 1 px border.strong, text.primary | raised bg | raised + 1 px berry.400 border | 38 % opacity |
| Ghost | transparent, text.secondary | raised bg | raised + text.primary | 38 % opacity |
| Destructive | danger bg + text.inverse | danger + hover scrim | danger + pressed scrim | 38 % opacity, never a disabled destructive as the only option |

States also include **loading**: 16 px spinner replacing the leading icon, label retained,
`aria-busy="true"`, width frozen to prevent layout shift.
Do: one primary button per region; label is verb + object ("Import 4 files").
Don't: use primary for Cancel; disable a button to hide a validation error (render the one-line
field error instead); use white text on a berry fill; put a subtitle, caption or helper line under
the label — a button is its label and nothing else (R1).

### 7.2 Input / Search

Anatomy: optional 20 px leading icon · `<input>` · optional clear button (16 px, appears with a
value) · optional trailing affordance that is **data**, never prose (e.g. a unit, `kbps`). Height
36, radius `sm` (6), bg `surface.default`, border `border.control`; focus: bg
`surface.overlay`, border `berry.400`, plus the focus ring. Placeholder `text.tertiary`, `body-md`.

States: rest, hover (border.control + 8 % white scrim), focus, filled, disabled, invalid (danger
border + one `body-sm` line, icon first, ≤ 12 words, replacing the border colour), read-only (no
border, `numeric-md`).

**There is no helper-text slot.** No hint under the field, no format example, no character count
sentence, no "we'll check this for you". The label says what the field is; an error replaces the
border and adds one line; anything else that needed saying is a design problem (R1).

Search is the same control with: `/` focus shortcut, 200 ms debounce, results count
announced politely, `Esc` clears then blurs, and a `No results` state that echoes the query as
data. Search has no explanatory placeholder sentence — the icon plus `Search` (visible label or
`aria-label`) is the whole control.
Do: always render a visible `<label>` (or `aria-label` for the search field in a topbar where the
placeholder plus icon is unambiguous). Don't: use placeholder as the label; use a 1 px focus
outline only (needs the 2 px ring); submit on every keystroke; add helper text.

### 7.3 IconButton

Anatomy: button with a single 20 px icon. Visual box 36×36 (28 for in-row actions); the hit area
is at least 32×32 and reaches 48×48 via padding where the control is the row's primary pointer
target. Radius `sm`. Variants: ghost (default), secondary, destructive ghost.
States: rest (text.secondary), hover (raised bg + text.primary), focus-visible (ring),
pressed (pressed scrim), disabled, selected (`aria-pressed`: berry.400 icon + berry-tinted bg).
Do: require `aria-label`. A tooltip is a
**discovery aid for a non-conventional glyph only**: ≤ 4 words, the name of the action, never an
explanation of the control (R2). Conventional glyphs (play, pause, next, search, close,
remove, more) get no tooltip at all. Don't: use an icon button for a primary action; stack more
than three in a row without grouping; invent an icon for a concept that has a label elsewhere.

### 7.4 Sidebar nav item

Anatomy: 20 px icon · label (`body-md`) · optional count badge (`numeric-md`, right-aligned).
Height 36, padding-x 12, radius `sm`, full-bleed within the 12 px sidebar padding.
States: rest (text.secondary icon + label), hover (raised bg, text.primary), active (raised bg,
text.primary, 3 px berry.500 leading rule inset 4 px, icon berry.400), focus-visible ring,
later destinations (stats) keep their slot and are **not** labelled in the UI — a milestone chip
in the nav is copy, not information (R1, R4). The milestone lives in the docs and the frame
caption.
Do: group with `label-xs` headers ("Browse", "Playlists"); keep order stable across releases;
keep a count where it is data (a number of tracks). Don't: use an active pill that changes the
item's width; hide labels at ≥ 1024 px (collapse to 72 px moves labels into tooltips, it does not
remove the icon's meaning).

### 7.5 Track table row

Anatomy: index or playing indicator (32 wide, `numeric-md` tertiary) · artwork 40 (`radius.xs`) with
an overlaid icon-only play/pause button (16 px `Play` glyph with accessible name `Play <title>`, or `Pause` glyph with `Pause <title>` while that row is the playing track) · title (`title-sm`, primary) over artist (`body-sm`, secondary) · album (`body-md`,
secondary, truncated) · genre (badge-less `body-sm` tertiary) · format (`numeric-md`, e.g. `FLAC
24/96`) · bitrate (`numeric-md`) · duration (`numeric-md`, right-aligned) · row actions on
hover/focus (Add to queue, More).
Height 48 comfortable / 36 compact. Divider 1 px `border.subtle` between rows only (not above the
first). Hover `raised`; selected `surface.selected` #2A1724 + 2 px berry.500 inline-start rule + `aria-selected`;
playing: **static** 3-bar mark (no animation, no equaliser loop) + berry.500 title, text stays
primary elsewhere. The title/artist pair is the row's **only** secondary line and it carries data
(`Halcyon Drift · 6:12`), never a status phrase or a caption (R1, R5).
The thumbnail play/pause button is an additional pointer affordance over the artwork:
`color.scrim.player` fill, `radius.xs`, `text.primary` glyph, hidden at rest (`opacity: 0`, no
pointer events) and revealed on row hover, row `focus-within` or its own `focus-visible`,
transitioning opacity with `motion.duration.fast` / `motion.easing.standard`. It plays the row
without selecting it or opening details; when that row is the current track it swaps to the
`Pause` glyph with `aria-label` `Pause <title>` and toggles pause/resume without restarting the
queue, returning to `Play` on pause or when another track becomes current. `Enter` on the focused
row and double-click still play, so no action is hover-only.
Keyboard: roving tabindex, `↑/↓`, `Home/End`, `Enter` play, `Shift+Enter` play next,
`Ctrl/Cmd+Enter` queue.
Do: keep duration right-aligned in a fixed-width mono column. Don't: colour a row by file format;
animate the playing indicator (it is static and must survive reduced motion unchanged); put a
sentence or a micro-label inside a cell; use `:hover` to reveal the only path to "remove".

### 7.6 Album card

Anatomy: artwork 168×168 (`radius.md`, 1:1, no baked border) · title (`title-sm`, 2 lines max) ·
artist (`body-sm`, secondary) · optional year/count (`numeric-md`, tertiary) · play affordance
(44 px circle, berry.500, on-accent icon) bottom-right, overlapping the artwork by 12 px.
Grid gap 16/24, card width fluid between 168 and 200, artwork scales with the column.
States: rest, hover (artwork scale 1.02 + play affordance visible; disabled under reduced motion),
focus-within (ring on the whole card, play affordance visible), selected (2 px berry.400 outline),
loading (skeleton block, same aspect).
Do: make the whole card one link, with the play button as a nested button (`stopPropagation`).
Don't: crop the artwork to a circle; overlay text on artwork.

### 7.7 Badge / chip

Badge (read-only status): height 20, radius `pill`, padding-x 8, `label-md`, bg `surface.overlay`,
text `text.secondary`. Semantic variants add a 6 px dot or a 14 px icon and use the semantic text
colour on the same neutral background — never a filled red/green pill.
Tones: neutral, success, warning, danger, info, berry (active filter), teal.
Chip (interactive filter): height 28, radius `pill`, border `border.strong`,
text `text.secondary`; selected: `surface.overlay` bg, 1 px berry.400 border, text primary, leading
check icon.
Do: keep one tone per meaning and the word count at two or fewer. Don't: use a badge as a button;
use `label-xs` (uppercase) inside a badge; encode a number's meaning by hue (lossless is a neutral
badge with mono text); put an explanation in a badge; put a milestone (`M3`, `M4`) in a badge —
milestones are documentation, never UI.

**Copy budget for a badge (R1, R2).** A badge holds the **name of the state** — `Offline`,
`Imported`, `Duplicate`, `Needs review` — never a sentence, never a restatement of the icon beside
it. When the glyph is conventional (check, alert, diamond, dot) the badge may be the glyph alone
with an accessible name and no text. `Already in library` is the name of the duplicate state;
`Same SHA-256 as a 320 kbps MP3 added 4 Oct` is a detail-panel fact, not a badge.

### 7.8 Progress bar and waveform seek

Progress bar: 4 px track (`border.strong`, radius pill), fill berry.500 for playback, violet.500
for uploads, success/danger on completion/failure. Never a gradient. Always accompanied by a
`numeric-md` percentage or byte pair, except on the player seek bar where the times carry it.
Indeterminate: a 35 % violet fill travelling with `duration.base` `linear` **only while the
request is in flight**, `aria-valuetext="Processing"`; it stops with the operation and is never a
loop on an idle screen. A static spec render draws it as a fixed 35 % fill.

Waveform seek (the player bar; real peaks arrive in M4): bar width 3, gap 2, min height 2, played
`berry.500`, unplayed `teal.500` at 40 % opacity. The waveform is `aria-hidden` decoration drawn
*inside* a 44 px-high range input; keyboard and screen-reader behaviour come from the range, and
the drawn bars never imply peak accuracy until audio analysis lands.
Do: keep the hit area 44 px high even when the visual is 4 px. Don't: animate the fill with an
easing curve; use red for buffering (use `border.strong`); make the waveform the only seek target;
give the waveform a gradient.

### 7.9 Upload row

Anatomy: 40 px file/artwork tile or format icon · filename (`title-sm`, truncated, full value in
tooltip) · meta line (`numeric-md` 11–13, data only: `FLAC · 34.2 MB` then
`182.4 MB / 412.8 MB · 44 %`) · state indicator (icon or dot + at most one word) · progress bar
(violet) · actions (pause/resume, retry, remove) · duplicate link.
Height 72.
States: `queued`, `hashing`, `uploading`, `paused`, `retrying`
(`Retrying · 8 s`), `processing` (indeterminate bar, `Processing`), `done` (success check + Open),
`failed` (danger line ≤ 12 words + Retry where the error code is retryable + Remove), `failed`
with `file_damaged` (alert icon, state word **Damaged**, the one-line message `This file is
damaged and could not be repaired.`, no Retry), `duplicate` (neutral `Already in library` + Open),
`cancelled`.
Do: keep failed rows until dismissed; show bytes *and* percent; keep the filename visible while
processing; hold the reason to one line. Don't: red-fill the row; auto-dismiss a done row in
under 4 s; use a per-file modal; animate progress with easing; print a second sentence under a
failed row (a codec roadmap is documentation, not a row).

### 7.10 Toast

Anatomy: 20 px icon · message (`body-md`, **one line, ≤ 4 words**) · optional action (text button,
a verb) · dismiss. No subtext, no secondary line, no detail sentence — the durable record lives in
the import results, not in the toast (R1).
Position: bottom-left of the content area (clear of the 248 px sidebar, or the 72 px collapsed
sidebar), 24 px above the player bar and `space.6` from the content edge, so a persistent toast
never covers the sidebar's Settings item. Surface `overlay`, 1 px `border.subtle`, shadow 2,
radius `md`, padding `space.3 space.4`, z `toast`.
Timing: 6 s default, 8 s with an action, **errors persist** until dismissed. Max one visible,
queued behind it, 3 s minimum between.
A11y: `role="status"`, `aria-live="polite"`; destructive confirmations never live only here.
Do: offer Undo for reversible actions (clear queue, metadata save); keep the
message to the name of the outcome (`Upload complete`). Don't: toast an error that needs a
decision; toast upload progress (the drawer owns it); stack them; write a second line.

### 7.11 Modal

Modal: max-width 560, padding `space.6`, radius `lg`, surface `overlay`, border
`border.subtle`, shadow 3, scrim `color.scrim.modal`. Title `title-lg`, actions right-aligned (safe
on the left, destructive on the right). Focus trap, `Esc`, restore focus.
States: enter `decelerate` 220, exit `accelerate` 140; reduced motion = instant.

**Body: data or nothing.** A modal has a title, then either a field set, a list, or a single data
line (a filename, a count, bytes). It never has an explanatory paragraph, and it never restates
the title in a sentence. A destructive confirm names the object and the count — `Delete 3 tracks`
— and nothing else (R1).
Do: one overlay at a time; keep the body to data the user must see to decide. Don't: nest modals;
put a form in a toast; dismiss a modal on a scrim tap when it holds unsaved edits; write a body
paragraph to justify the dialog.

### 7.12 Empty state

Anatomy: one 32 px icon · title (`title-md`, ≤ 3 words) · **one** action. Nothing else: no body
copy, no illustration, no secondary action, no docs link.
States: brand-new (no data ever), filtered-to-nothing (data exists elsewhere), search-no-results
(echoes the query as data), error-adjacent (server unreachable → one line ≤ 12 words + Retry).
Copy: icon + ≤ 3 words + one action (`Library empty` + `Upload`). Filtered states offer
`Clear filters` as the one action.
Do: distinguish "empty" from "filtered everything out" with the icon and the title, never with a
paragraph. Don't: add a body sentence, an illustration larger than 120 px, a docs link, or a
background treatment behind the empty state — canvas only, flat fill, flat glyph. Don't repeat an
action the app bar already offers: while the empty state carries a control, the bar hides its own,
because one action is one control.

### 7.13 Skeleton loader

Anatomy: blocks with the final layout's radii and heights (`radius.xs` for artwork, `sm` for text
runs), flat `surface.raised` at 60 % opacity. **Static**: no shimmer, no sweep, no animation of
any kind.
Rules: mirror the real layout (row height, artwork size, column widths); render the number of
items that will fit the viewport; appear only after 400 ms of loading (avoid a flash on fast LAN
responses); announce once with `role="status"` "Loading library", not per block, and do not add a
visible label.
Reduced motion: identical to the default — the skeleton is already static, so nothing changes
when durations resolve to 0 ms.
Do: use skeletons for tables, grids and the player's artwork slot. Don't: use a skeleton for a
button (use the button's own spinner); animate a skeleton block or give it a moving highlight;
show more than one skeleton pattern on a screen.

### 7.14 Toggle / switch

Anatomy: label (`body-md`, primary) · switch (track 36×20, thumb 16, radius pill, on = berry.500 +
on-accent? **no** — thumb is `text.primary`, track is berry.500; off: track `border.strong`, thumb
`text.secondary`). No description line under the label: the label names the setting, the current
state shows the value (R1).
Hit area 48 high.
States: on, off, hover (track lightens one step), focus-visible (ring around the track), disabled
(38 %), pending (thumb shows a 12 px spinner while the server call is in flight).
Do: persist immediately and confirm with no toast; use for settings only. Don't: use a switch for
an action ("Upload"), for a multi-choice, or as a tri-state; add helper copy.

### 7.15 Transport mode button (shuffle, repeat)

Anatomy: the 48 px IconButton box with a 20 px Lucide glyph — `shuffle`, `repeat` or `repeat-1`.
Same geometry as the previous/next buttons beside it, so enabling the mode did not reflow the
transport (`DESIGN.md` §5.5).
States: rest (`text.secondary` glyph, no fill), active (`aria-selected`; berry.400 glyph — colour
reinforces the state, never carries it alone), pressed (raised bg), focus-visible (ring),
disabled (38 % `text.disabled`, used only where a mode does not exist).
Repeat cycles off → all → one, and the accessible name states the mode (`Repeat off`, `Repeat all`,
`Repeat one`) so a screen reader neither repeats one word nor depends on the glyph. Shuffle's name
stays `Shuffle` with `aria-selected` carrying on/off.
Do: keep the glyph only — no badge, no counter, no tooltip sentence. Don't: announce the mode with
a toast, or hide the control when the mode is off.

### 7.16 Filter select

The Genre and Format filters on Tracks use the native `<select>` wrapped by a token-styled
chevron (`Select` in `components/ui.tsx`). Anatomy: the field skin of §7.2 (`component.input.height`,
`component.input.border`, `component.input.radius`, `component.input.bg`, text `text.primary`,
padding-left `space.3`, padding-right `calc(space.8 + space.1)`) · a 16 px `ChevronDown`
(`select-chevron`) at `space.3` from the right edge, vertically centred, `text.tertiary`,
`pointer-events: none`, `aria-hidden`; the platform arrow is hidden with `appearance: none` so the
dark palette never shows a white native control. Options paint `surface.overlay` with
`text.primary`. States: rest, hover (`border.strong`), focus (`component.input.bg-focus`,
`component.input.border-focus`), focus-visible (the standard focus ring), open (native list).
Transition: background and border with `motion.duration.instant` / `motion.easing.standard`.
Do: keep the native `<select>` semantics and an `aria-label` (`Genre`, `Format`). Don't: build a
custom dropdown; restyle the options' type or add a second chevron.

### 7.17 Enrichment panel

Shown on Album, Artist and Track detail only when both the `enrichment.musicbrainz`
capability and `features.externalEnrichment: true` are present. Anatomy: a `.section` with
`.section-head` — heading `Metadata` (`title-sm`) and one secondary button labelled
`Refresh metadata` (cached row only; no button while missing) · an optional one-line
`ErrorBanner` · a `.metadata-card` (`surface.default`, 1 px `border.subtle`, `radius.md`,
`space.4` padding) holding the facts instead of the shared stats list. The card opens with the
optional `body-sm` `text.secondary` artist biography paragraph, then a `.metadata-grid`
(`repeat(auto-fit, minmax(calc(space.20 + space.10), 1fr))`, gap `space.4` × `space.5`): each
fact is a `<div>` pairing a `dt` (`label-xs`, `text.secondary`) with a `dd` (`body-sm`,
`text.primary`, `overflow-wrap: anywhere`; `numeric-md` for `Fans`, `Albums` and `Length`).
Null and empty facts are omitted; tags, ISRCs, aliases, genres and members render as wrapped
neutral `.badge` chips, one per value, and list and link facts span the full grid row. Safe
external links render as `.metadata-link` pills (`label-md`, `surface.raised`, 1 px
`border.subtle`, `radius.pill`, `berry.400` text, `berry.300` on hover, `ExternalLink` glyph
`aria-hidden`); the Wikipedia link is the CC BY-SA attribution, visible as a link, never helper
prose. Fans and albums format with thousands separators; track length formats as a duration.
Artist facts also show, when the fallback provider supplies them, `Fans` and `Albums`; album and
track facts show `Genres` and album `Links` when present. Artist detail shows the cached photo
(Deezer or Wikimedia) in `.artist-glyph` through the authenticated media proxy when
`enrichment.image` exists, with the existing monogram fallback on absence or load failure; album
detail shows the cached external cover when no embedded cover exists. States: never fetched
(compact skeleton, no button), cached (facts + `Refresh metadata`), loading (button spinner,
`aria-busy`), error (one line — `No metadata match was found.` on `not_found`, `Metadata
provider did not answer.` on `service_unavailable`, the shared UI line otherwise), absent
(capability or feature flag missing).
The panel is keyed by entity id at both call sites (`ArtistPage`, `AlbumPage`): an entity change
resets facts, error and busy state, and an in-flight success or error from the previous entity is
ignored (request sequence plus mounted/entity guard).
No new tokens: the panel uses the existing section, surface, border, radius, badge, button,
focus-ring, error-banner and artist-glyph tokens; `.stat-list` / `.stat-row` stay exclusive to
the stats and search surfaces.

### 7.18 Pattern playlist dialog

Opened by `From pattern` on the Playlists page. Anatomy: the standard §7.11 Modal (`wide`) titled
`New playlist from pattern`; fields `Name` (prefilled with the pattern's suggested name, editable,
`maxLength` 200) and `Pattern` (`By artist`, `By genre`, `By decade`, `By format`, `Recently added`,
`Most played`), then the pattern's own picker — a `.picker-list` of checkbox rows for artist or
genre (wrapper `.pattern-picker`: flex column, gap `space.2`), or a single field select for the
decade, format, time range or play threshold; footer `Cancel` and the primary `Create playlist`.
Name is trimmed and validated against `playlistCreateSchema`; invalid values show an inline field
error (`A playlist needs a name.` / `Playlist names are at most 200 characters.`), set
`aria-invalid`, and keep `Create playlist` disabled. Generated names stay within the same 200
characters (`PLAYLIST_NAME_MAX`): a single long artist falls back to `By artist: 1 artist`, and
long genre joins fall back to `By genre: N genre(s)`. One submit lock and one idempotency key per
identical payload attempt (a retry reuses the key; a changed name or rules gets a new key); inputs,
selects and checkboxes are disabled while busy while `Cancel`, Close and Escape stay enabled.
Closing or unmounting while a request is in flight resets the mutation and drops its response — no
toast, `onSaved`, invalidation or error update after close. States: `Create playlist` disabled until
the pattern is valid and the name passes; inline `ErrorBanner` when the create request fails;
existing empty states for an empty artist or genre picker. It builds a smart playlist's closed rule
vocabulary client-side and posts to the existing `POST /playlists`; no new endpoint or visual token
exists for it.

---

## 8. Token mapping

The renderer imports `packages/design-tokens/dist/tokens.css` once, at the app root, and reads the
custom properties from the generated file. A component uses the semantic token — never a
primitive, never a literal.

| Token | CSS custom property | Where the renderer uses it |
| --- | --- | --- |
| `color.surface.canvas` | `--color-surface-canvas` | route background, gate backdrop |
| `color.surface.default` | `--color-surface-default` | inputs, cards, sidebar |
| `color.surface.raised` | `--color-surface-raised` | hovered rows, menus, upload rows |
| `color.surface.overlay` | `--color-surface-overlay` | modal, focused input, selected chip |
| `color.surface.sunken` | `--color-surface-sunken` | player bar |
| `color.text.primary` | `--color-text-primary` | titles, row labels, values |
| `color.text.secondary` | `--color-text-secondary` | metadata, artist lines, nav labels at rest |
| `color.accent.berry.500` | `--color-accent-berry-500` | primary fill, active nav rule, playhead |
| `color.text.on-accent` | `--color-text-on-accent` | label on a berry fill |
| `color.semantic.danger` | `--color-semantic-danger` | destructive fill, field errors, failed upload rows |
| `color.border.subtle` | `--color-border-subtle` | hairlines, table dividers, card outlines |
| `color.border.control` | `--color-border-control` | input and control outlines |
| `color.artwork.1`–`6` | `--color-artwork-1` … | cover placeholder picks deterministically; never a gradient |
| `radius.pill` | `--radius-pill` | buttons, chips, badges, progress track |
| `radius.md` (10) | `--radius-md` | album artwork, modal |
| `radius.xs` (4) | `--radius-xs` | row artwork, skeleton blocks |
| `space.4` (16) | `--space-4` | cell padding, button padding-x, grid gap |
| `typography.body-md` | `.t-body-md` | default UI text, table cells, menu items |
| `typography.label-xs` | `.t-label-xs` | sticky table headers, section eyebrows (uppercase already applied) |
| `typography.numeric-md` | `.t-numeric-md` | durations, bitrates, sizes, counts (`font-variant-numeric: tabular-nums`, mono family) |
| `shadow.2` | `--shadow-2` | menu, toast and drawer elevation — overlays only |
| `motion.duration.base` | `--motion-duration-base` | drawer and panel transitions |
| `motion.easing.standard` | `--motion-easing-standard` | transform, size, route |
| `size.control.md` (36) | `--size-control-md` | input and button height |
| `size.control.lg` (44) | `--size-control-lg` | the primary CTA of a screen and the album play button |
| `size.touch-target-min` (48) | `--size-touch-target-min` | the hit area around a transport or seek control |
| `z.modal` (40) | `--z-modal` | the modal layer |

Cover placeholders map to the flat `color.artwork.*` tokens; there is no gradient mapping because
there is no gradient token.

---

## 9. Iconography

- **Set:** [Lucide](https://lucide.dev) (ISC/MIT), vendored as SVG source in the renderer; no
  runtime download, no icon font.
- **Grid:** 24×24 viewBox, stroke only (`fill="none"`), `stroke="currentColor"`,
  `stroke-linecap="round"`, `stroke-linejoin="round"`.
- **Stroke:** rendered at 20 px, the source `stroke-width` is **1.8** in the
  24 viewBox so the painted stroke is 1.5 px (1.8 × 20/24). At 16 px use 2.0; at 24 px use 1.5.
  Never scale a 20 px icon by CSS transform to fake another size.
- **Sizes:** `size.icon.sm` 16 (inline with 11–13 px text), `md` 20 (default: nav, buttons, rows),
  `lg` 24 (player transport secondary), `xl` 32 (empty states).
- **Colour:** always `currentColor` from the surrounding text token. An icon never has its own
  colour except the playing indicator, the active nav rule and semantic status icons.
- **Exceptions, and why:** (1) the brand mark is a custom two-shape SVG filled flat
  `accent.berry.500`; (2) the play/pause glyph is a filled custom shape — Lucide's stroke triangle
  at 20 px reads light next to a 56 px berry circle; (3) the 3-bar playing indicator is a CSS
  primitive, **static** (no animation), not an icon; (4) the waveform is data,
  never an icon.
- **Labels:** an icon-only control requires `aria-label`.
  A tooltip is a discovery aid for a **non-conventional** glyph only, ≤ 4 words, and never
  an explanation of the control (R2, `DESIGN.md` §7 copy budget). Conventional actions get no
  tooltip. In the sidebar, icon + label are always both present.

---

## 10. Artwork and assets

| Context | Size | Radius | Notes |
| --- | --- | --- | --- |
| Table row thumb | 40 (`size.artwork.thumb`) | `xs` 4 | square, `object-fit: cover` |
| Player bar / upload row / review card | 56 (`size.artwork.row`) | `sm` 6 | |
| Album card | 168 (`size.artwork.card`) | `md` 10 | grid column, fluid to 200 |
| Album detail header | 240 (`size.artwork.detail`) | `lg` 14 | fixed, does not scale with viewport |

The API exposes one cover per track (`GET /tracks/{id}/cover`). The renderer decodes once, caches
the decoded bitmap, and downscales per target size in memory.
There is no size query parameter and no per-size request — the client owns rendering sizes.

**Fallback artwork:** a flat `color.artwork.1`–`6` tile — assigned by a stable hash of the album
or track id, so a given album always gets the same colour — plus a monogram: first grapheme of the
album title, uppercased, `font.sans` 600, sized at 40 % of the tile, colour `text.secondary`,
optically centred. No icon inside the tile, no gradient, no pattern, no texture (R3).

**Rules:** no text baked into an image; no rounded corners, borders, shadows or overlays baked in
(the client clips and styles); 1:1 only, never cropped to a circle except the (rejected) avatar
case, which does not exist in this product; grayscale/duotone treatments are banned — the artwork
is the user's.

---

## 11. Definition of done for a new component

A component is not merged until all twelve are true.

1. **States:** rest, hover, focus-visible, pressed, disabled, loading (where applicable), empty,
   error — each rendered in Storybook.
2. **Token-only:** no hex, rgb, px length, ms, or shadow literal outside `tokens.css`. The lint
   rule passes with no suppression.
3. **Semantic wiring:** the component reads `component.*` tokens (or `color.text.*` where no
   component token exists), never primitives directly.
4. **Keyboard:** every interactive element is reachable and operable by keyboard, with a visible
   ring that is not clipped by `overflow: hidden`.
5. **Screen reader:** a name, a role, a state; `aria-live` only where a change must be announced;
   no announcement storms from progress ticks.
6. **Contrast:** every text/background pair it can produce is in the §2.3 table and passes, or the
   combination is explicitly forbidden in code (not just in the docs).
7. **Reduced motion:** verified with the OS setting on; nothing disappears when durations are 0.
8. **Zoom/text scale:** verified at 200 % browser zoom without clipping or overlap.
9. **Copy:** every string is in `en.json` (`i18n` from day one, `ARCHITECTURE.md` §10) and follows
   `DESIGN.md` §7 — no hard-coded English in the component.
10. **Golden test:** a Playwright screenshot of the state matrix from the desktop, committed
    with the theme pinned; diffs require an explicit update commit.
11. **Docs:** the component's row in this section is updated if anatomy, sizes or states changed —
    the same PR, because a design system that lags the code is just a colour palette.
12. **Conforms to R1–R5** (`DESIGN.md` §1.1): no gradients, glow, shimmer or pulse; no helper
    text, subtext or explanatory paragraph on screen; every visible string within the §7 copy
    budget; one accent and one filled primary per screen; icon-only with an accessible name where
    the action is conventional.

---

## 12. Changing the system

- New token: add to `tokens.json`, rebuild, use it. No ADR.
- Rename or remove a token: ADR + codemod + a release note, because the shipped renderer consumes
  it.
- New component: proposal in an issue with the anatomy drawn in ASCII, then the §11 checklist.
- New colour, radius, duration or spacing step: needs a stated use case that the existing scale
  cannot express. "It looked better" is not one; `space.5` is not a rounding error to fix.
- Escape hatches (`platform.*` in `tokens.json`) are for genuine platform differences only, and
  every addition must be justified in this file's §8. There is currently one: `platform.desktop`
  (density, scrollbar, navigation shape).
