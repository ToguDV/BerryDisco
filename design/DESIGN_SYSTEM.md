# BerryDisco — Design System

> Status: **Accepted** (2026-12-23) · Tokens v2.0.0 (`berry-dark`) · Scope: M0–M4 · Normative source: [`tokens.json`](tokens.json).
> This file explains **how to implement** the tokens; it never invents values. When this document
> and `tokens.json` disagree, `tokens.json` wins and this file is the bug.
> Rationale for the token pipeline: [`../docs/adr/0009-design-token-pipeline.md`](../docs/adr/0009-design-token-pipeline.md).
> Visual language policy: [`../docs/adr/0030-afterglow-visual-language.md`](../docs/adr/0030-afterglow-visual-language.md).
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
        └──► packages/design-tokens/dist/tokens.css   :root { --color-surface-raised: …; … }
```

- The build **resolves** DTCG aliases (`{color.accent.berry.500}`) at generation time. Generated
  CSS never contains `var(--x)` chains: every custom property holds a value.
- Generated files are **build output**. Editing `dist/tokens.css` by hand is a review reject; the
  fix goes into `tokens.json` plus a rebuild. The CSS carries dimensions in px, durations in
  milliseconds, `cubic-bezier(...)` easings, resolved typography composites (font family resolved
  from `font.display`, `font.ui` or `font.numeric`), and gradient/glass recipes as custom
  properties.
- One theme only (`berry-dark`). The surface ramp is named semantically so a light theme can be
  added in M3 by adding `$themes` entries, not by renaming tokens.
- Adding a value is additive and needs no ADR. **Removing or renaming** a token needs an ADR and a
  codemod, because the shipped renderer consumes it.
- Current version: **2.0.0** (2026-12-23, Afterglow visual language,
  [ADR-0030](../docs/adr/0030-afterglow-visual-language.md)). Version 2.0.0 replaces the v1.2.0
  restraint policy: it restores the `gradient` group (`brand`, `brand-soft`, `vivid`, `warm`,
  `text`, `sheen`), adds `color.glass.*` (`bg`, `bg-soft`, `bg-strong`, `bg-active`, `stroke`,
  `stroke-strong`, `fill`, `fill-strong`, `highlight`, `fallback`) and `glass.blur-sm|md|lg` /
  `glass.saturate|saturate-soft`, `shadow.pop` / `glow-berry` / `glow-iris`, `font.display|ui|mono`
  roles (`font.sans` and `font.numeric` remain legacy stacks; typography resolves `display`, `ui`
  and `numeric`), five motion durations (120/200/320/520/880 ms) with `out`, `spring`, `in-out`
  and `snap` easings, radii 6/10/14/20/26/34/pill, and layout/z tokens for the floating dock, Now
  Playing, palette and gate. All v1.x semantic and component token names remain valid. Version
  1.3.0 removed `layout.mobile` and `platform.mobile` with the Android client
  ([ADR-0023](../docs/adr/0023-desktop-only-client.md)); 1.2.0 was the restraint policy now
  superseded, and 1.1.0 fixed contrast defects D-01–D-03.

### 1.2 Naming

| Layer | Rule | Example |
| --- | --- | --- |
| DTCG path | lowercase, kebab, dot-separated, most-general first | `component.button.primary.bg-hover` |
| CSS custom property | `--` + path with dots → dashes | `--component-button-primary-bg-hover` |

Property names describe **role, not appearance**: `text.secondary`, not `text.grey`. A token may
never be named after a screen (`player-bg`) or a component's private opinion (`card-shadow-2`).

### 1.3 Primitive vs semantic — the only rule that matters

Three tiers:

1. **Primitive** — `color.accent.berry.500`, `space.4`, `radius.md`, `motion.duration.fast`, `glass.blur-md`. Raw
   values with no opinion about usage.
2. **Semantic** — `color.text.secondary`, `color.border.strong`, `color.surface.overlay`. They
   answer *what it means*, and they are what screens use.
3. **Component** — `component.button.primary.bg`, `component.upload.progress-fill`. They answer
   *where it goes*, and they are what a component implementation uses.

**Components never reference primitives.** `backgroundColor: var(--color-accent-berry-500)` inside
a Button is a bug; it must be `var(--component-button-primary-bg)`. Screens never reference
component tokens — a screen places components, it does not paint them.

A component token may alias a semantic token or a recipe token (such as `gradient.brand`), and a
semantic token may alias a primitive. A component token may **not** alias another component's
token: that couples two components and makes the next redesign a refactor instead of a token
edit.

### 1.4 What may be hard-coded

Nothing visual. The complete allow-list:

| Allowed literal | Where | Why |
| --- | --- | --- |
| `0` | any property | it is the absence of a value |
| `100%`, `100dvh`, `1fr`, `auto`, `calc()` over tokens | layout | layout math, not design values |
| `1px` | **only** via `var(--border-width-hairline)` | borders are tokens; the hairline is a token too |
| `2px` | **only** via `var(--border-width-focus)` | focus ring width |
| hex, `rgb()`, `hsl()`, raw `rgba()` | **never** in component code | colours, scrims, tints, glass fills and selected-row backgrounds are tokens (`color.*`, `color.glass.*`, `color.scrim.*`, `component.table-row.bg-selected`) |
| `linear-gradient()`, `radial-gradient()`, `conic-gradient()` | only through `var(--gradient-*)` | gradient stops live in `tokens.json`; no component invents stops |
| `backdrop-filter` blur/saturate values | only through `blur(var(--glass-blur-*)) saturate(var(--glass-saturate*))`, on the floating layers in §2.5 | glass recipe values are tokens; the `1px` in `@supports (backdrop-filter: blur(1px))` is a feature-query probe, not a style value |
| `box-shadow` layers | only through `var(--shadow-*)` | neutral elevation and glow recipes are tokens |
| artwork-derived ambient colour | only a runtime custom property (RGB triplet) painted on an ambient background layer behind content/scrim | the playing cover is user data, not a palette literal; it never colours text, controls, borders, focus or status, and falls back to `color.artwork.*` |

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
| `surface.canvas` | app background, route background, Now Playing base | cards, panels (they need separation) |
| `surface.sunken` | dock backing, inset wells | anything that must look clickable |
| `surface.default` | sidebar, cards, table body | modals |
| `surface.raised` | hovered rows, menus, popovers, selected nav item | page background |
| `surface.overlay` | focused inputs, chips, menus, opaque overlay fallback | large areas (it reads as a floating layer) |
| `surface.selected` | selected table/list rows | hover state, page background |
| `border.subtle` | 1 px separators, table dividers, card outlines | focus indication |
| `border.strong` | table header rule, grouped control edges, emphatic separators | input outlines (use `border.control`), decorative flourishes |
| `border.control` | input and control outlines — 3.23:1 on canvas / 3.11 on surface | separators (too loud), emphasis |
| `text.primary` | titles, row labels, values | long-form prose on `overlay` at 11 px |
| `text.secondary` | metadata, artist lines, row secondary data, nav labels at rest | the only copy of a critical value |
| `text.tertiary` | non-essential duplicates, codes, placeholders (6.51:1 on canvas) | labels, actions, anything the user acts on, essential metadata on overlays (use `text.secondary`) |
| `text.quaternary` | non-text decorative marks only | any text — even 4.62:1 on canvas is reserved decoration |
| `text.disabled` | disabled labels and icons only | "unavailable" messaging — that needs words |
| `text.on-accent` | text/icons on berry.500/400/300/200 fills | white on berry, `on-accent` on berry.700, text on dark surfaces |
| `text.on-brand` | white text/icons on `gradient.brand` (min 5.55:1) or berry.700 | plain berry.500/400 fills (contrast fails) |
| `accent.berry.300` | text and icons on berry-tinted rows | large text blocks |
| `accent.berry.400` | hover fill, focus ring, link text, hovered icon | resting body text |
| `accent.berry.500` | primary fill, playhead, active nav rule, selected underline | body text on `raised` |
| `accent.berry.600` | dropzone border, inset outlines, progress track accent | white text, filled buttons with dark labels |
| `accent.berry.700` | pressed fill (`component.button.primary.bg-pressed`) with `text.on-brand`; deep border/inset | `text.on-accent` (3.53:1), anything the user reads |
| `accent.violet.*` | upload progress, stats series, secondary emphasis, focus accents | success/error meaning |
| `accent.teal.*` | waveform fill, data series, success reinforcement | success semantic (use `semantic.success`) |
| `accent.blue.*`, `accent.gold.*`, `accent.lime.*` | secondary data/editorial accents and artwork-derived ambient harmony | semantic state, body copy alone without a text token |
| `semantic.*` | status text, status icons, destructive fills | branding, charts series |
| `status.*` | defined status colours (reserved; Settings → Server shows no explicit online/offline dot) | general purpose emphasis |
| `scrim.*` | modal and player scrims behind glass/overlays | any surface that stays visible |
| `color.glass.bg*`, `color.glass.stroke*`, `color.glass.highlight` | floating-layer fills/borders/highlight and neutral secondary-button/input/badge fills | glass recipe on rows, body content or inline controls |
| `color.glass.fill`, `fill-strong`, `fallback` | dock/drawer/palette/modal/gate fills over a scrim; `fallback` is the opaque no-backdrop-filter surface | text colour, any surface without a scrim or fallback |

### 2.2 Forbidden combinations (hard rules)

1. White on any plain berry or violet fill: 2.86:1 on berry.500, 2.39:1 on berry.400, 4.23:1
   on violet.500. Use `text.on-accent` on solid berry fills (6.85:1 on berry.500) or `text.on-brand`
   on `gradient.brand` (≥ 5.55:1 across all stops) or berry.700 (5.55:1).
2. `text.primary` on `accent.berry.500` (2.63:1) and on `accent.berry.400` (2.21:1).
3. `text.on-accent` on `accent.berry.700` (3.53:1). Berry.700 carries `text.on-brand` as the
   pressed primary fill (`component.button.primary.bg-pressed`); berry.600 is a primitive for
   borders, icons and insets, not a primary fill.
4. `text.tertiary` as the only label, placeholder-as-label or any essential text, and
   `text.quaternary` as any text (4.62:1 on canvas, 4.45:1 on surface; reserved non-text
   decoration). On overlays metadata uses `text.secondary` (9.01:1).
5. `semantic.success`/`danger`/`warning` as a background for anything but `text.inverse` text,
   and never as a chart series colour.
6. Any raw gradient, glass blur, coloured shadow, halo, shimmer or pulse outside tokens — and
   any glass recipe on table rows, cards, body content or inline controls (R3, §2.5). There is
   no `linear-gradient()` literal, no `backdrop-filter: blur(...)` literal and no raw glow in
   component code: gradient values come from `gradient.*`, glass values from `color.glass.*` +
   `glass.*`, glow from `shadow.glow-*`.
7. `accent.berry.*` and `semantic.danger` adjacent as the only distinction between "brand" and
   "destructive" — destructive is always a filled `danger` **and** a verb ("Delete 3 tracks").
8. Any colour pair below 3:1 for non-text UI boundaries. `border.control` (3.23:1 on canvas,
   3.11:1 on surface) passes but still pairs with a persistent visible label; `border.subtle` and
   `border.strong` are 1 px separators, never the only input boundary.
9. Glass text or controls over arbitrary artwork without a `color.scrim.*` or opaque fallback;
   more than 3–4 glass layers visible at once; ambient artwork colour behind body text without an
   ink surface/scrim.
10. `shadow.glow-berry` / `shadow.glow-iris` on table rows, cards, text, inputs or instead of
    the focus ring; glow is limited to the primary action/play affordance and ambient artwork
    accents.

### 2.3 Contrast table (computed from tokens v2.0.0, sRGB)

Ratios below are computed from the current palette; glass rows are composites over the named
scrim/fallback.

| Foreground | Background | Ratio | Allowed |
| --- | --- | --- | --- |
| text.primary #F7F4FF | canvas #06050D | 18.68 | yes |
| text.primary | surface / raised / overlay | 17.98 / 17.24 / 16.20 | yes |
| text.secondary #BEB4DC | canvas / surface / raised / overlay | 10.39 / 10.00 / 9.59 / 9.01 | yes |
| text.tertiary #968CB8 | canvas / surface / raised / selected | 6.51 / 6.27 / 6.01 / 5.64 | yes (non-essential metadata) |
| text.tertiary | overlay #1A1530 | 5.65 | yes, but overlays use `text.secondary` for metadata |
| text.quaternary #7D7399 | canvas / surface | 4.62 / 4.45 | no text; non-text decoration only |
| text.on-accent #1A0510 | berry.500 #FF5CA8 | 6.85 | yes |
| text.on-accent | berry.400 / berry.300 / berry.200 | 8.17 / 10.07 / 13.06 | yes |
| text.on-accent | berry.600 #E0308A / berry.700 #C41E74 | 4.62 / 3.53 | berry.600 pass; berry.700 no |
| text.on-brand #FFFFFF | gradient.brand stops #C41E74 / #6C3CE0 / #3558D6 | 5.55 / 6.25 / 5.97 | yes — white on brand gradient / berry.700 only |
| #FFFFFF | berry.500 | 2.86 | never |
| text.primary | berry.500 | 2.63 | never |
| berry.500 / berry.400 / berry.300 | canvas | 7.10 / 8.47 / 10.43 | yes (text, icons) |
| berry.600 | canvas | 4.79 | yes (component use: borders/icons) |
| violet.400 / violet.500 | canvas | 7.45 / 4.79 | yes |
| violet.600 | canvas | 3.25 | decoration only |
| teal.400 / teal.500 | canvas | 13.71 / 10.94 | yes |
| blue.400 / blue.500 | canvas | 8.21 / 5.49 | yes; blue.600 3.40 fails |
| gold.400 / gold.500 | canvas | 13.35 / 11.09 | yes |
| success / warning / info | canvas | 11.80 / 11.09 / 9.55 | yes |
| danger #FF6470 | canvas / surface / overlay | 7.06 / 6.80 / 6.12 | yes |
| text.inverse #06050D | danger #FF6470 | 7.06 | yes |
| focus ring berry.400 | canvas / overlay | 8.47 / 7.34 | yes (needs 3:1) |
| border.control #665C74 | canvas / surface | 3.23 / 3.11 | input outlines, with a persistent label |
| status.offline #8B8297 | raised | 5.12 | reserved status colour; no current UI binding |
| selected row surface.selected #251228 | primary / secondary / tertiary | 16.17 / 8.99 / 5.64 | yes |
| gradient.text stops #FFC2DD / #FF7BB7 / #C9B8FF / #5EEAD4 | canvas | 13.54 / 8.47 / 11.38 / 13.71 | large display headings only (R3) |
| glass.fill over scrim.modal over canvas (≈ #0E0A1B) | primary / secondary / tertiary | 17.94 / 9.97 / 6.25 | composite; always with scrim + fallback |
| glass.fill-strong over scrim.modal over canvas (≈ #110D21) | primary / secondary / tertiary | 17.53 / 9.74 / 6.11 | composite |
| color.glass.fallback #130F24 | primary / secondary / tertiary | 17.24 / 9.59 / 6.01 | opaque fallback |

### 2.4 Resolved defects (tokens v1.1.0 history; palette re-based in v2.0.0)

D-01, D-02 and D-03 were fixed in `tokens.json` v1.1.0 on 2026-12-05. The table records the
v1.1.0 computed evidence; `tokens.json` v2.0.0 (Afterglow,
[ADR-0030](../docs/adr/0030-afterglow-visual-language.md)) re-based the palette and keeps all three
closed:

| ID | Was (before v1.1.0) | v1.1.0 fix | Evidence at v1.1.0 (historical) |
| --- | --- | --- | --- |
| D-01 | `color.text.tertiary` #7C7389 — 4.39 / 4.13 / 3.89 | `#8B8297` | 5.39 / 5.08 / 4.78 / 4.60; 4.38 on `overlay` |
| D-02 | `component.button.primary.bg-pressed` = `{color.accent.berry.600}` — 3.71 with `on-accent` | `#EB6698` (berry.400 −8 % black) | 6.42 with `on-accent` |
| D-03 | `color.border.strong` as `component.input.border` — 1.52 on surface | new `color.border.control` `#665C74` | 3.15 on canvas / 2.96 on surface |

Current v2.0.0 equivalents (see §2.3): D-01 `text.tertiary` = 6.51 / 6.27 / 6.01 / 5.64; D-02
pressed primary is berry.700 with `text.on-brand` = 5.55; D-03 `border.control` = 3.23 / 3.11 wired
to `component.input.border`, still paired with the persistent visible label. Also since v1.1.0:
`component.table-row.bg-selected` points at `color.surface.selected` (berry.500 at 10 % flattened
over `surface.default`) and carries no raw `rgba()` literal.

**v1.2.0 (restraint policy, superseded).** The `gradient` group and accent shadow token were
removed and `color.artwork.1–6` added as flat monogram backgrounds. A build that still emits the
v1.2.0 flat-only palette is stale and must be regenerated.

**v2.0.0 (Afterglow, ADR-0030).** Restores `gradient.*` (`brand`, `brand-soft`, `vivid`, `warm`,
`text`, `sheen`) and adds `color.glass.*`, `glass.blur-*` / `saturate*`, `shadow.pop` /
`glow-berry` / `glow-iris`, display/UI/mono font roles, five motion durations/easings and larger
radii. All v1.x semantic and component token names remain valid.

Open contrast defects: none. The forbidden combinations in §2.2 remain forbidden — they are rules,
not bugs.

### 2.5 Depth, glass and motion (Afterglow policy)

`tokens.json` v2.0.0 and [ADR-0030](../docs/adr/0030-afterglow-visual-language.md) replace the flat
restraint rules R3/R4. Depth is allowed only where it carries hierarchy, state or playback, and
only through tokens.

| Token group | Use | Hard constraints |
| --- | --- | --- |
| `gradient.brand` | primary buttons, play affordance, gate CTA | `text.on-brand` only; ≥ 5.55:1 across stops |
| `gradient.brand-soft`, `gradient.vivid`, `gradient.warm` | hero/ambient backdrops, data fills, progress rings, large accents | no body copy on top unless it sits on an ink surface/scrim with a passing pair; no raw stops |
| `gradient.lyric-fade` | vertical edge mask of the Now Playing lyric viewport (`mask-image`) | alpha stops only; never a painted background, text colour or fill |
| `gradient.text` | large display headings (`display-*`, `title-xl`/`title-lg`) | never body, labels, controls or numbers; stops verified 8.47–13.71 on canvas |
| `gradient.sheen` | glass/primary highlight layer only | token only; never text colour |
| `color.glass.bg*`, `stroke*`, `highlight` | neutral secondary-button/input/badge/chip fills and glass borders/highlight | no `backdrop-filter` recipe on rows, cards, body content or inline controls |
| `color.glass.fill`, `fill-strong` + `glass.blur-sm|md|lg` / `saturate*` | **floating glass layers only**: player dock, Now Playing compact controls, importer drawer, command palette, modal and gate | max 3–4 visible glass layers; always over `color.scrim.modal`/`player`; opaque fallback `color.glass.fallback` (or `surface.overlay`) when `backdrop-filter` is unsupported; never on table rows/content; contrast per §2.3 |
| `shadow.1`/`2`/`3`, `shadow.pop` | neutral elevation on true overlays/dock; `pop` for palette/drawer | never animate shadows; no shadow on canvas cards/rows |
| `shadow.glow-berry`, `shadow.glow-iris` | primary action/play glow and ambient artwork accents | never on table rows, cards, text, inputs or as a focus ring |
| artwork-derived ambient colour | runtime data from the playing cover, painted behind content/scrim as an ambient glow/background | never tints the artwork itself, chrome text, controls, borders, focus or status; fixed fallback `color.artwork.*`; pauses with playback and stops under reduced motion |

Glass recipe (token-only; values come from `tokens.css`):

```css
background: var(--color-glass-fill);
backdrop-filter: blur(var(--glass-blur-md)) saturate(var(--glass-saturate));
border: var(--border-width-hairline) solid var(--color-glass-stroke);
box-shadow: inset 0 var(--border-width-hairline) 0 var(--color-glass-highlight), var(--shadow-2);
```

Fallback: when `backdrop-filter` is unsupported (`@supports not (backdrop-filter: blur(1px))`
or a runtime check), the floating surface uses `color.glass.fallback` (opaque) and keeps its
`color.border.subtle`/`glass.stroke` border; text contrast then uses the opaque row in §2.3. Never
leave text over live artwork without a scrim. `backdrop-filter` is never animated.

**Banned:**

| Banned | Why | Instead |
| --- | --- | --- |
| raw `linear-gradient()`/`radial-gradient()`/`conic-gradient()` or raw `rgba()` in components | two sources of truth; stops and fills belong to tokens | `var(--gradient-*)`, `color.*`, `color.glass.*`, `color.scrim.*` |
| glass recipe on table rows, cards, body content or inline controls | costs GPU at density and harms contrast/legibility | solid `surface.*` + 1 px `border.subtle`; `color.glass.bg` as a flat fill only if needed |
| more than 3–4 glass layers visible at once, or glass without a scrim/fallback | GPU budget and unpredictable backdrop contrast | reduce layers, raise a lower layer to solid ink, keep `color.glass.fallback` |
| `filter: blur()` on chrome/body or text over untinted artwork without scrim | decorative blur costs GPU; contrast is not guaranteed | `surface.overlay` / `color.glass.fallback` + `color.scrim.*` |
| glow on rows, cards, text or as focus ring | reads as state that isn't there; fails 1.4.11 chain | `shadow.glow-*` only on primary/play/ambient; `component.focus-ring` for focus |
| gradient text in small/body/label/numeric type | accessibility and legibility policy | `gradient.text` on large display headings only |
| shimmer, skeleton sweep, sparkle, particles, confetti | celebration/decoration without data | static `surface.raised` block; state icon/glyph |
| idle ambient loops or ambient motion while paused/hidden/reduced-motion | animation with no playback meaning | pause with playback/window visibility; stop under reduced motion (R4, §6) |
| patterned/textured cover placeholders | placeholders are deterministic flat tiles | `color.artwork.1–6` + monogram |

Real album art is user content and may contain anything. The client never adds a gradient, tint,
blur or overlay on top of the artwork itself; ambient colour is derived from the *playing* cover
only as a separate background layer behind content/scrim. `color.artwork.*` remains the flat
fallback tile when artwork is absent or extraction fails.

---

## 3. Typography

Families: `font.display` = **Bricolage Grotesque** (titles and hero, 700), `font.ui` = **Inter**
(interface, 400–700) and `font.mono` = **JetBrains Mono** (tabular numbers; the numeric typography
tokens resolve the legacy `font.numeric` alias to the same stack). `font.sans` remains the legacy
display+UI stack for compatibility. All faces are self-hosted in the desktop bundle; the HTML
prototype uses the documented system fallback because it must not touch the network. The
generator resolves every `font.<role>` referenced by a typography composite (`display`, `ui`,
`numeric`/`mono`, legacy `sans`).

| Token | Family · size / line / weight | Tracking | Use |
| --- | --- | --- | --- |
| `display-hero` | display · 46 / 46 / 700 | −0.035em | Hero on Home, Now Playing title, gate |
| `display-page` | display · 36 / 38 / 700 | −0.032em | Page title (`<h1>`) |
| `display-lg` | display · 40 / 44 / 700 | −0.03em | Login headline, large header, one per screen |
| `display-md` | display · 32 / 36 / 700 | −0.025em | Album and artist titles, stats headline |
| `title-xl` | display · 22 / 28 / 600 | −0.02em | Section hero, playlist title, modal title |
| `title-lg` | display · 20 / 26 / 700 | −0.02em | Screen section title, dock label |
| `title-md` | display · 17 / 24 / 600 | −0.015em | Section headings, card titles, dialog titles |
| `title-sm` | ui · 15 / 20 / 600 | −0.005em | Row titles, upload filenames, nav group labels |
| `body-lg` | ui · 15 / 22 / 400 | 0 | Documentation only — there is no in-app prose (R1) |
| `body-md` | ui · 14 / 20 / 400 | 0 | Default UI text, table cells, menu items |
| `body-sm` | ui · 13 / 18 / 400 | 0 | Metadata, artist lines, field errors |
| `label-md` | ui · 13 / 16 / 500 | 0 | Buttons, chips, tabs, badges |
| `label-xs` | ui · 11 / 14 / 700 | +0.14em, uppercase | Table column headers, section eyebrows, group labels |
| `numeric-md` | numeric · 13 / 18 / 400 | 0 | Durations, bitrates, sizes, counts, percentages, timestamps |
| `numeric-sm` | numeric · 11 / 14 / 400 | 0 | Dense secondary data (upload meta, queue positions, compact rows) |
| `numeric-xs` | numeric · 10 / 12 / 500 | +0.02em | Densest mono labels only (micro badges, chart axis ticks) |

**Rules.**

1. **Numbers are mono.** Any value that can change while the user watches — elapsed time,
   remaining time, byte counters, upload %, track count, bitrate, file size, play count — uses
   `numeric-md` (or `numeric-sm`/`numeric-xs` where the layout is dense and the value is secondary).
   Separators inside a run stay in the same run (`3:42` not `3` + `:` + `42`).
2. Mono is **never** used for prose, labels or titles. A filename in `title-sm` is UI; only its
   size and bitrate next to it are mono.
3. Uppercase exists only via `label-xs`. Applying `text-transform: uppercase` elsewhere is a
   reject; letter-spacing is a token property, not a screen decision.
4. Never go below 10 px; `numeric-xs` (10 px) and `label-xs` (11 px) are for dense data/headers
   only, never for body or essential labels.
5. Line height is part of the token; components must not override it. Vertical centring in a
   54 px comfortable (or 42 px compact) row is done with flex, not with a line-height change.
6. Truncation: one line with `text-overflow: ellipsis` on rows; two lines maximum on album cards
   (`-webkit-line-clamp: 2`); the full value is always reachable in the detail panel or the row's
   own tooltip. A tooltip may carry the truncated value; it never carries an explanation.
7. Font weight is not an emphasis mechanism on its own — `text.primary` plus `title-*` carries
   hierarchy. Bold body text inside a paragraph is not used, because nothing in this product needs
   an inline emphasis inside prose.
8. `gradient.text` is allowed only on large display headings (`display-*`, `title-xl`/`title-lg`)
   and never on body copy, labels, controls or numerics (§2.5).

---

## 4. Spacing and density

Base 4 px. Consumers use the scale directly for layout and component padding tokens for control
internals; both resolve to the same numbers.

| Purpose | Comfortable (default) | Compact (option) |
| --- | --- | --- |
| Table row height | 54 (`component.table-row.height-comfortable` / `layout.desktop.row-height-comfortable`) | 42 (`…height-compact`) |
| Cell padding vertical | `space.3` (12) | `space.2` (8) |
| Cell padding horizontal | `space.4` (16) | `space.3` (12) |
| Gap between icon and label | `space.2` (8) | `space.2` (8) |
| Button padding-x | `space.4` (16) | `space.3` (12) |
| Card padding | `space.4` (16) | `space.3` (12) |
| Panel / drawer padding | `space.6` (24) | `space.4` (16) |
| Section gap | `space.6` (24) | `space.4` (16) |
| Page gutter | `space.8` (32) | `space.6` (24) |
| Artwork in a row | `size.artwork.thumb` (40) | hidden (42 row leaves no room for 40 art) |

Compact mode is a preference (`Settings → Appearance → Density`), applied per window,
persisted per user. It hides the artwork column and the genre/added columns; it never shrinks a
pointer target below 28 px (`size.control.sm`), and the floating dock stays 78 px inside the
92 px `layout.desktop.player-bar-height` clearance.

**Radii** (`radius.*`) are token-only and follow the Afterglow ramp:

| Token | Value | Use |
| --- | --- | --- |
| `radius.xs` | 6 | row artwork/skeleton, thumbnail play overlay |
| `radius.sm` | 10 | inputs, ghost buttons, icon buttons, sidebar nav, upload tiles |
| `radius.md` | 14 | album cards, toast, metadata card, small panes |
| `radius.lg` | 20 | modals, detail artwork, panels |
| `radius.xl` | 26 | hero cards, floating dock, large cards |
| `radius.2xl` | 34 | full-bleed hero/overlay containers |
| `radius.pill` | 999 | buttons, badges, chips, progress track, switches |

`space.0`, `space.px`, `space.half` and `space.20` exist for edge alignment, optical half-steps and
large screens; `space.5` (20) is the album and artist header padding, the floating dock's
horizontal inset (`layout.desktop.player-dock-inset` is 14) and the modal body's padding. Nothing
in between, ever — 18 px and 22 px gaps are how a design system stops being one.

---

## 5. Elevation and the surface ramp

In a near-black UI, separation comes from the ink surface ramp and hairlines; shadows describe
how far a floating layer sits above the content, and token glows mark primary actions and
ambient artwork only.

| Layer | Surface / recipe | Separator | Elevation |
| --- | --- | --- | --- |
| Canvas / route | `surface.canvas` | — | none |
| Sidebar, card, table body | `surface.default` | 1 px `border.subtle` | none |
| Hovered row, active nav | `surface.raised` / `gradient.brand-soft` tint | — | none — hover is a surface change, not a layer |
| Menu, popover, tooltip | `surface.raised` | 1 px `border.subtle` | `shadow.1` |
| Toast | `surface.overlay` | 1 px `border.subtle` | `shadow.2` |
| Focused input, chip, badge | `color.glass.bg-soft` / `surface.overlay` | 1 px `color.glass.stroke` or `border.control` | none — inline controls are not floating layers |
| Player dock | `color.glass.fill` + `glass.blur-md` + `glass.saturate-soft` over `color.scrim.player` | 1 px `color.glass.stroke` + inset `color.glass.highlight` | `shadow.2` |
| Importer drawer | `color.glass.fill-strong` + `glass.blur-lg` + `glass.saturate` over `color.scrim.modal` | 1 px `color.glass.stroke-strong` | `shadow.3` |
| Modal / command palette | `color.glass.fill-strong` + `glass.blur-lg` + `glass.saturate` over `color.scrim.modal` | 1 px `color.glass.stroke-strong` | `shadow.pop` (palette) / `shadow.3` (modal) |
| Gate | `color.glass.fill-strong` + `glass.blur-lg` over `color.scrim.modal` + ambient backdrop | 1 px `color.glass.stroke-strong` | `shadow.pop` |
| Now Playing overlay | `surface.canvas` + ambient artwork backdrops; chips/controls use `color.glass.bg` + `glass.blur-sm` | `color.glass.stroke` | `shadow.1` on compact controls only |

Glass recipes are **token-only** and **floating-layer-only** (§2.5): `color.glass.fill` /
`fill-strong` + `glass.blur-*` + `glass.saturate*` + `color.glass.stroke*` + optional
`color.glass.highlight`; the opaque fallback is `color.glass.fallback` (or `surface.overlay`) via
`@supports not (backdrop-filter: ...)`. The dock uses the soft recipe (`blur-md`, `saturate-soft`),
the drawer/palette/modal/gate the strong recipe (`blur-lg`, `saturate`). `glass.blur-sm` is for
compact controls inside Now Playing and palette rows. Max 3–4 visible glass layers; never on
table rows, cards, body content or inline controls.

Shadows: `shadow.1` (menus/tooltip), `shadow.2` (toast/dock), `shadow.3` (drawer/modal), `shadow.pop`
(palette/gate) are neutral elevation. `shadow.glow-berry` and `shadow.glow-iris` are allowed only
on primary actions/play affordances and ambient artwork accents — never on table rows, body
content or text, and never as a focus indicator. Never animate a shadow; pair every overlay with
its scrim and opaque fallback. z-index comes from `z.*` only: `z.sticky-header` (10) <
`z.player-bar`/`z.player-dock` (20/36) < `z.modal` (40) < `z.now-playing` (44) <
`z.drawer-scrim` (48) < `z.drawer` (49) < `z.tooltip`/`z.palette` (60) < `z.toast` (70) <
`z.gate` (75); no component invents a value between layers.

---

## 6. Motion

| Token | Value | Use |
| --- | --- | --- |
| `duration.instant` | 120 ms | tap/press colour, icon swap, focus ring appear |
| `duration.fast` | 200 ms | hover, chips, rows, menu/tooltip |
| `duration.base` | 320 ms | panels, drawers, overlays, queue reorder |
| `duration.slow` | 520 ms | screen and panel transitions, artwork crossfade |
| `duration.long` | 880 ms | base cycle for ambient motion while music plays |
| `easing.standard` | cubic-bezier(0.2, 0, 0, 1) | transform, size, default |
| `easing.decelerate` | cubic-bezier(0, 0, 0, 1) | enter (drawer, modal, toast) |
| `easing.accelerate` | cubic-bezier(0.3, 0, 1, 1) | exit (dismiss, collapse) |
| `easing.emphasized` | cubic-bezier(0.2, 0, 0, 1) | artwork crossfade / emphasis |
| `easing.out` | cubic-bezier(0.16, 1, 0.3, 1) | reveals, screen transitions, play affordance |
| `easing.spring` | cubic-bezier(0.34, 1.56, 0.64, 1) | small confirmation/toast/magnetic affordance only |
| `easing.in-out` | cubic-bezier(0.65, 0, 0.35, 1) | ambient breathing/loops |
| `easing.snap` | cubic-bezier(0.2, 0.8, 0.2, 1) | quick snap/toggle/chip state |
| `motion.reduced-motion.override` | 0 ms | applied under `prefers-reduced-motion: reduce` |

**Three jobs, that is the complete list.**

1. **Orient** — route/screen changes and overlay enter/exit use transform (≤ 14 px) + opacity with
   `decelerate`/`accelerate` or `out`, capped at `duration.slow` (drawers/overlays `base`). They
   never block interaction.
2. **Confirm** — hover, press, focus, toggle, chip, toast and small button affordances use
   `instant`/`fast` and `standard`/`snap`/`out`; `spring` is limited to small confirmations
   (toast, magnetic button tilt, ≤ 1.04 scale) and never to transport, seek or looping motion.
3. **Accompany playback** — ambient motion (vinyl rotation, progress ring, playing equaliser,
   artwork glow breathing) runs **only while audio is actively playing and the window is visible**.
   It pauses with `animation-play-state: paused` when playback pauses or the window is hidden, uses
   `duration.long` (880 ms) as its base cycle (token-scaled multiples, `linear` for rotation or
   `in-out` for breathing), and stops on a static frame under reduced motion.

Data motion is the remaining exception: progress bars advance `linear` because bytes/time moved;
indeterminate travel runs only while its request is in flight and stops with it. Staggered
entrance choreography is limited to non-critical card/row entrance with total delay ≤
`motion.duration.slow` (520 ms) and is disabled under reduced motion.

**Banned:** parallax; spring/bounce physics on transport or seek; animating `width`, `height`,
`top` or `box-shadow` (use transform/opacity); auto-playing text marquees; repeated stagger on
focus/typing/table updates; easing on a progress bar; hover scale on anything larger than an
album artwork (and there, ≤ 1.02); animating a table row's height when added or removed; any
idle/background loop, shimmer, pulse, sparkle or breathing halo when music is not playing.

**Reduced motion:** when `prefers-reduced-motion: reduce` is set, every duration token resolves to
`motion.reduced-motion.override` (0 ms): drawers and modals appear, crossfades become cuts, hover
scale and spring are removed, ambient loops stop, and the playing indicator becomes static bars.
Skeletons are already static. Scrolling still works and progress still advances — motion that
*is* the information survives as a position update.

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
| Primary | `gradient.brand` bg + `text.on-brand` (≥ 5.55:1) | `gradient.brand` + `shadow.glow-berry` | `component.button.primary.bg-pressed` (berry.700) with `text.on-brand` (5.55:1) | 38 % opacity, no events |
| Secondary | `color.glass.bg`, 1 px `color.glass.stroke`, `text.primary` | `color.glass.bg-strong` | `surface.raised` + 1 px berry.400 border | 38 % opacity |
| Ghost | transparent, `text.secondary` | `surface.raised` bg | `surface.raised` + `text.primary` | 38 % opacity |
| Destructive | `semantic.danger` bg + `text.inverse` (7.06:1) | danger + hover scrim | danger + pressed scrim | 38 % opacity, never a disabled destructive as the only option |

States also include **loading**: 16 px spinner replacing the leading icon, label retained,
`aria-busy="true"`, width frozen to prevent layout shift. Primary gradient/glow comes only from
tokens; hover glow is `shadow.glow-berry`, never a raw gradient or custom shadow.
Do: one primary button per region; label is verb + object ("Import 4 files").
Don't: use primary for Cancel; disable a button to hide a validation error (render the one-line
field error instead); use white text on a plain berry or violet fill; put a subtitle, caption or
helper line under the label — a button is its label and nothing else (R1).

### 7.2 Input / Search

Anatomy: optional 20 px leading icon · `<input>` · optional clear button (16 px, appears with a
value) · optional trailing affordance that is **data**, never prose (e.g. a unit, `kbps`). Height
36, radius `sm` (10), bg `color.glass.bg-soft`, border `color.glass.stroke`; focus: bg
`component.input.bg-focus` (`surface.overlay`), border `component.input.border-focus`
(`berry.400`). Input-like controls use that 1 px border/fill change only — no outer outline and no
box-shadow halo (`berry.400` on overlay 7.34:1). Placeholder `text.tertiary`, `body-md`.
Inline inputs are not floating layers: no `backdrop-filter` and no shadow; glass recipe is only
for the floating surfaces in §2.5.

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
outline ring — text/search inputs, `.fake-input`, `.search-inline`, `.filter-field`, `.search-big`,
`.field input/select/textarea`, `.input`, `.select`, `.inline-control select`, `.detail-playlist
select` and `.rule-editor select/input` use the border/background focus state, while the 2 px
`focus-visible` ring stays for buttons, links, rows, cards, toggles and sliders; submit on every
keystroke; add helper text.

### 7.3 IconButton

Anatomy: button with a single 20 px icon. Visual box 36×36 (28 for in-row actions); the hit area
is at least 32×32 and reaches 48×48 via padding where the control is the row's primary pointer
target. Radius `sm` (10). Variants: ghost (default), secondary, destructive ghost.
States: rest (`text.secondary`), hover (`surface.raised` bg + `text.primary`), focus-visible (ring),
pressed (pressed scrim), disabled, selected (`aria-pressed`: berry.400 icon + berry-tinted bg).
On the dock/Now Playing, an active control may use a filled glyph with `berry.300`/`berry.500`
token fill; glass controls sit over `color.glass.bg` only on floating surfaces.
Do: require `aria-label`. A tooltip is a
**discovery aid for a non-conventional glyph only**: ≤ 4 words, the name of the action, never an
explanation of the control (R2). Conventional glyphs (play, pause, next, search, close,
remove, more) get no tooltip at all. Don't: use an icon button for a primary action; stack more
than three in a row without grouping; invent an icon for a concept that has a label elsewhere.

### 7.4 Sidebar nav item

Anatomy: 20 px icon · label (`body-md`) · optional count badge (`numeric-md`, right-aligned).
Height 36, padding-x 12, radius `sm` (10), full-bleed within the 12 px sidebar padding.
The sidebar is the persistent ink shell (`surface.default`, 1 px `border.subtle`) — not a glass
floating layer; only the dock/drawer/palette/Now Playing/gate use the glass recipe.
States: rest (`text.secondary` icon + label), hover (`surface.raised` bg, `text.primary`), active
(`surface.raised` / `gradient.brand-soft` tint, `text.primary`, 3 px berry.500 leading rule inset
4 px, `berry.400` icon), focus-visible ring, later destinations (stats) keep their slot and are
**not** labelled in the UI — a milestone chip in the nav is copy, not information (R1). The
milestone lives in the docs and the frame caption.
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
Height 54 comfortable / 42 compact. Divider 1 px `border.subtle` between rows only (not above the
first). Hover `surface.raised`; selected `surface.selected` + 2 px berry.500 inline-start
rule + `aria-selected`; playing: **playback-linked** equaliser + berry.500 title, text stays
primary elsewhere. The equaliser animates only while playback is active (it pauses with playback
or a hidden window and becomes static bars under `prefers-reduced-motion`); no glow on rows. The
title/artist pair is the row's **only** secondary line and it carries data
(`Halcyon Drift · 6:12`), never a status phrase or a caption (R1, R5).
The thumbnail play/pause button is an additional pointer affordance over the artwork:
`color.scrim.player` fill, `radius.xs` (6), `text.primary` glyph, hidden at rest (`opacity: 0`, no
pointer events) and revealed on row hover, row `focus-within` or its own `focus-visible`,
transitioning opacity with `motion.duration.fast` (200 ms) / `motion.easing.standard`. It plays the row
without selecting it or opening details; when that row is the current track it swaps to the
`Pause` glyph with `aria-label` `Pause <title>` and toggles pause/resume without restarting the
queue, returning to `Play` on pause or when another track becomes current. `Enter` on the focused
row and double-click still play, so no action is hover-only.
Keyboard: roving tabindex, `↑/↓`, `Home/End`, `Enter` play, `Shift+Enter` play next,
`Ctrl/Cmd+Enter` queue.
Do: keep duration right-aligned in a fixed-width mono column. Don't: colour a row by file format;
keep the equaliser moving when paused, hidden or under reduced motion; put a glow on a row; put a
sentence or a micro-label inside a cell; use `:hover` to reveal the only path to "remove".

### 7.6 Album card

Anatomy: artwork 168×168 (`radius.md` 14, 1:1, no baked border) · title (`title-sm`, 2 lines max) ·
artist (`body-sm`, secondary) · optional year/count (`numeric-md`, tertiary) · play affordance
(44 px circle, `gradient.brand` fill with `text.on-brand`, optional `shadow.glow-berry` on hover)
bottom-right, overlapping the artwork by 12 px.
Grid gap 16/24, card width fluid between 168 and 200, artwork scales with the column.
States: rest, hover (artwork scale 1.02 + play affordance visible; hover lift via transform only;
disabled under reduced motion), focus-within (ring on the whole card, play affordance visible),
selected (2 px berry.400 outline), loading (skeleton block, same aspect).
Do: make the whole card one link, with the play button as a nested button (`stopPropagation`).
Don't: crop the artwork to a circle; overlay text on artwork.

### 7.7 Badge / chip

Badge (read-only status): height 20, radius `pill`, padding-x 8, `label-md`, bg `component.badge.bg`
(= `color.glass.bg`), text `text.secondary`. Semantic variants add a 6 px dot or a 14 px icon and
use the semantic text colour on the same neutral background — never a filled red/green pill.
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

Progress bar: 4 px track (`component.player.progress-track`, radius pill), fill from the component
token: berry.500 for playback, violet.500 for uploads, success/danger on completion/failure. Use
the component token; a gradient fill is allowed only if a token maps it and never as text. Always
accompanied by a `numeric-md` percentage or byte pair, except on the player seek bar where the
times carry it.
Indeterminate: a 35 % violet fill travelling with `duration.base` `linear` **only while the
request is in flight**, `aria-valuetext="Processing"`; it stops with the operation and is never a
loop on an idle screen. A static spec render draws it as a fixed 35 % fill.

Waveform seek (the dock / Now Playing; real peaks arrive in M4): deterministic bars seeded by the
track id (56 in the dock, 72 in Now Playing), bar width `flex: 1` between
`component.player.waveform-bar-min-width` (2) and `max-width` (6), heights 16–100 % of the
container, played `gradient.warm`, unplayed `color.glass.bg-active`. The dock waveform is the
compact variant (`space.6` 24 px high) with an 8 px playhead thumb (`text.primary`,
`shadow.glow-berry`) that stays visible at rest and grows on hover/drag; the drawn bars are
`aria-hidden` decoration *inside* the range control, and they never imply peak accuracy until
audio analysis lands. While the dock seek is dragged the stream is muted and the drawn position
previews the target; releasing commits `currentTime` once and unmutes, so no half-seeked audio
leaks during the gesture.
Do: keep the Now Playing hit area 44 px high even when the visual is 4 px, and keep the dock
seek's 24 px control height so the two-row transport fits the 78 px dock. Don't: animate the fill
with an easing curve; use red for buffering (use `border.strong`); make the waveform the only
seek target.

### 7.9 Upload row

Anatomy: 40 px file/artwork tile (`radius.sm` 10) · filename (`title-sm`, truncated, full value in
tooltip) · meta line (`numeric-md`/`numeric-sm` 11–13, data only: `FLAC · 34.2 MB` then
`182.4 MB / 412.8 MB · 44 %`) · state indicator (icon or dot + at most one word) · progress bar
(violet) · actions (pause/resume, retry, remove) · duplicate link. Rows sit in the floating
importer drawer (§7.21), 72 high; the dropzone glow/ring animates only while a batch is active and
stops under reduced motion/pause.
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
Position: bottom-left of the content area (clear of the 252 px sidebar, or the 72 px collapsed
sidebar), 24 px above the 92 px dock clearance and `space.6` from the content edge, so a persistent
toast never covers the sidebar's Settings item. Surface `overlay`, 1 px `border.subtle`, `shadow.2`,
radius `md` (14), padding `space.3 space.4`, z `toast` (70). Enter with `motion.duration.fast`
/decelerate or the bounded spring; exit `accelerate`; reduced motion = instant cut.
Timing: 6 s default, 8 s with an action, **errors persist** until dismissed. Max one visible,
queued behind it, 3 s minimum between.
A11y: `role="status"`, `aria-live="polite"`; destructive confirmations never live only here.
Do: offer Undo for reversible actions (clear queue, metadata save); keep the
message to the name of the outcome (`Upload complete`). Don't: toast an error that needs a
decision; toast upload progress (the drawer owns it); stack them; write a second line.

### 7.11 Modal

Modal: max-width 560, padding `space.6`, radius `lg` (20), glass `color.glass.fill-strong` +
`glass.blur-lg` + `glass.saturate` over `color.scrim.modal` with opaque fallback
`color.glass.fallback` / `surface.overlay`, border `color.glass.stroke-strong`, shadow `shadow.3`.
Title `display-md` or `title-xl`, actions right-aligned (safe on the left, destructive on the
right). Focus trap, `Esc`, restore focus.
States: enter `decelerate` `duration.base` (320 ms), exit `accelerate` `duration.fast` (200 ms);
reduced motion = instant.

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

Anatomy: the 48 px hit area around a 44 px (`size.control.lg`) IconButton box with a 20 px Lucide
glyph — `shuffle`, `repeat` or `repeat-1`. Same geometry as the previous/next buttons beside it, so
enabling the mode did not reflow the transport (`DESIGN.md` §5.5). Now Playing uses the same glyphs
in its larger controls.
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
`pointer-events: none`, `aria-hidden`. Every `<select>` (`.select`, `.field select`,
`.inline-control select`, `.detail-playlist select`, `.rule-editor select`) uses Chromium's
customizable select inside `@supports (appearance: base-select)`: `select, ::picker(select)` get
`appearance: base-select`; `.select` shows the custom chevron and hides `::picker-icon`, and the
other skins draw `::picker-icon` as a token chevron (`text.tertiary`, rotating on `:open`).
`::picker(select)` paints `surface.overlay` with 1 px `glass.stroke-strong`, `radius.md`, `space.1`
padding/margin, `shadow.pop`, `body-sm` and max-height `min(space.20 × 4, 50vh)`; options are
`surface.overlay`/`text.primary` with `space.1 space.3` padding, `radius.xs`, `min-height`
`size.control.sm`, hover/keyboard focus and `:checked` on `surface.selected`, `::checkmark` in
`berry.400`, disabled `text.disabled`. Fallback engines
(`@supports not (appearance: base-select)`) keep the native arrow and paint options
`surface.overlay`/`text.primary`, so the dark palette never shows a white native control or the
browser's blue menu. States: rest, hover (`border.strong`), focus (`component.input.bg-focus`,
`component.input.border-focus`, no outer ring and no radius change), open (`:open`). Transition:
background and border with `motion.duration.instant` / `motion.easing.standard`.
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

### 7.19 Player dock and Now Playing overlay

**Player dock** (persistent, every route): height `layout.desktop.player-dock-height` (78) inside
the `layout.desktop.player-bar-height` (92) clearance, inset `layout.desktop.player-dock-inset`
(14), radius `radius.xl` (26). Surface is the floating soft-glass recipe: `color.glass.fill` +
`glass.blur-md` + `glass.saturate-soft` over `color.scrim.player`, 1 px `color.glass.stroke` +
inset `color.glass.highlight`, `shadow.2`; z `z.player-dock` (36). Fallback under unsupported
`backdrop-filter` is `color.glass.fallback` / `surface.overlay`. Anatomy: 56 px artwork
(`size.artwork.row`, radius `sm` 10) that is also the expand target · title (`title-sm`,
`text.primary`) over artist (`body-sm`, `text.secondary`) · previous/next icon buttons (48 px hit
area, 20 px Lucide glyph) · 44 px play/pause button (`size.control.lg`) with `gradient.brand` and
`text.on-brand`, optional `shadow.glow-berry` while playing · waveform seek (§7.8) · volume ·
queue toggle (`aria-expanded`) · open Now Playing. It is the named `region` "Player"; controls
never shift geometry when shuffle/repeat activate.

**Now Playing overlay** (not a route; `z.now-playing` 44): opens from the dock artwork/button,
closes with `Esc`/close and restores focus to the dock trigger. Full-bleed `surface.canvas` with
artwork-derived ambient backdrops (runtime colour behind content/scrim only; never tinting the
artwork or chrome), a drawn record/vinyl (groove bands, lacquer sheen, printed label and spindle;
rotation only while playback is active; pauses with playback/hidden window; static under reduced
motion) that is also a vertical `role="slider"` scratch control (`Scratch record`, `aria-valuetext`
`Normal speed` / `N% faster` / `N% slower`): dragging up/down — or holding `↑`/`↓` when focused —
bends `playbackRate` across 0.5–1.75× with `preservesPitch=false` and turns the disc with the
gesture; releasing restores 1× and the spin resumes from the same angle, and a track change or
unmount restores the transport), progress ring, `display-hero`/`display-md` title and `body-md`
metadata, the 44 px-high waveform range, transport controls (the primary
play/pause is `size.control.xl` 56 with `gradient.brand`, `text.on-brand`, optional
`shadow.glow-berry`), context label (the queue source), and the queue list with the same reorder
keyboard path (`Alt+↑/↓`). Enter/exit use transform + opacity with `decelerate`/`accelerate`
(`duration.slow`/`base`), reduced motion = cut. No new endpoint: it reads the existing stream,
queue and telemetry APIs. Empty queue shows `Nothing queued`; errors use `Could not play this file`
+ Retry and keep the overlay open. Ambient loops stop when playback pauses or the window hides;
none runs under `prefers-reduced-motion`.

**Lyrics mode (ADR-0032).** The secondary row carries a `Lyrics` toggle (`aria-pressed`); in
lyrics mode the title block and queue are replaced by a `.np-lyrics` view: a compact
`.np-lyrics-head` with the 40 px `TrackArtwork` thumbnail (`size.artwork.thumb`, `radius.sm`),
track title (`title-sm` `text.primary`), artist (`body-sm` `text.secondary`) and right-aligned
provider name (`numeric-xs` capitals `text.tertiary`) plus the `Refresh lyrics` icon button, with
no hairline divider. Below it `.np-lyrics-scroll` is the scrollable, centred lyric column
(`role="region"`, `aria-label="Lyrics"`, `tabIndex={0}`, focus ring drawn inside the edge), with
`calc(space.20 * 2)` block padding so the first and last lines can reach the vertical centre and
a tokenised vertical fade mask (`mask-image: var(--gradient-lyric-fade)`, `gradient.lyric-fade`)
toward the top and bottom edges. Lines form a centred size/colour ladder computed by
`lyricLineDistance`: `.is-active` `display-md` `text.primary`; `.is-near` (±1) `title-lg`
`text.secondary`; `.is-mid` (±2) `title-sm` `text.tertiary`; `.is-far` (≥3) `body-md`
`text.tertiary`. The active line settles in with `transform` (translate + scale 0.97→1) over
`motion-duration-base` `motion-easing-out`; a duplicate `aria-hidden` `.np-lyric-fill` layer in
`accent.berry.300` is revealed left-to-right by `clip-path: inset(...)` from the `--lyric-progress`
custom property (0–1 from `lyricLineProgress` between the line's `timeMs` and the next one's),
written inside the rAF loop while playing without a React re-render. Paused, the store's
`currentMs` updates the active line and the fill on seek. The active line is auto-centred in the
scroll area (`scrollTo` `smooth`, `auto` under reduced motion) and carries `aria-current="true"`.
Under reduced motion the rAF loop is skipped, the duplicate fill layer is not rendered, the
active line stays static `text.primary` and scrolling is instant; the waveform, transport and
secondary row stay pinned below. At `max-height: 620px` the active line swaps to `title-xl` with
`space.3` gaps and `space.12` block padding. Plain-only lyrics render as centred static `title-md`
`text.secondary` lines in the same scroll region without highlight, mask or rAF; an instrumental
track shows `Instrumental`. In track view the live subtitle is a `.np-lyric-sub` button
(`body-sm` `text.secondary`, ellipsis, hover `color.glass.bg`) under the artist/album meta with
`aria-label="Lyrics: <line>"`. Loading shows a centred `role="status"` `title-md` line; empty
shows centred `MicVocal` + `No lyrics`; failures reuse the centred `ErrorBanner` (`Could not load
lyrics` + `Retry`).

### 7.20 Command palette

Overlay, not a route: `Ctrl/Cmd+K` opens/toggles it on any route (also the topbar search control),
`Esc` closes and restores focus to the trigger. Panel uses `color.glass.fill-strong` +
`glass.blur-lg` + `glass.saturate` over `color.scrim.modal`, 1 px `color.glass.stroke-strong`,
`radius.lg` (20), `shadow.pop`, z `z.palette` (60), opaque fallback `color.glass.fallback`.
Anatomy: 20 px search glyph · input (`component.input.height`, `body-lg`/`display` input text,
placeholder `Search or jump to…`) · list of command/result rows grouped by existing destination
or entity (icon + label `body-md`, optional shortcut `numeric-xs`/kbd chip, selected row
`surface.selected` + `aria-selected`) · optional footer hint row only if it is keyboard data, not
prose. Empty/error: `No commands or results for "<query>"` echoes the query as data; results
come from existing router destinations, existing actions and the existing search endpoint — no
new API, no new token. Keyboard: `↑/↓`, `Enter`, `Esc`; focus is trapped in the palette and
restored on close; pointer click runs the same command. Motion: enter `decelerate` `duration.base`
(320 ms), exit `accelerate` `duration.fast` (200 ms), reduced motion = cut.

### 7.21 Importer drawer

Overlay, not a route: a right-side floating drawer opened by `U`, the topbar upload control or
the sidebar Upload item, over any route; closing it leaves the route underneath and never cancels
uploads. Surface is the strong glass recipe: `color.glass.fill-strong` + `glass.blur-lg` +
`glass.saturate` over `color.scrim.modal` (`z.drawer-scrim` 48), border-left
`color.glass.stroke-strong`, `shadow.3`, z `z.drawer` (49), opaque fallback
`color.glass.fallback`; it is a floating layer, never applied to rows/content. Anatomy: header
`Importer` (`title-md`) + live batch count badge (§7.7) + pause/close buttons · body with
dropzone (`component.upload.dropzone-bg`, 1 px `component.upload.dropzone-border`, `radius.md` 14;
its ring/glow animates only while a batch is active and stops under reduced motion) · virtualised
upload rows (§7.9, 72 px, `radius.md` rows with `color.glass.bg` fills and `border.glass.stroke`) ·
footer summary (`numeric-md`, e.g. `3 imported · 1 uploading · 1 failed`) and `Retry failed` /
`Clear finished`. Keep the per-row words and failures from §7.9 (`file_damaged` says `Damaged` and
has no Retry); never add a second sentence. Motion: enter/exit transform + opacity with
`duration.base` (320 ms) `decelerate`/`accelerate`; row entrances may stagger up to
`duration.slow` total, disabled under reduced motion. No new endpoint; uploads/resume stay in the
main process (ADR-0017).

### 7.22 Downloads page (Soulseek, ADR-0031)

Capability-gated screen (never rendered without `soulseek` and `features.soulseek`). Header and
search reuse §7.2: `.search-big` holds the search input, a leading search glyph and a `sm` primary
`Search` button as the row's only action. Results sit in a plain surface table
(`surface.default`, 1 px `border.subtle`, `radius.lg`, no glass on rows): file name over muted
folder (`body-sm` + `numeric-xs`, ellipsis), format and `Lossless` chips (§7.7), numeric columns
(`numeric-sm`), peer name plus a neutral availability chip (`Free slot` uses `aqua`). The action
column is a `sm` primary `Download` button with an accessible name naming the file; while that
result has an active download the button is replaced by a neutral status pill (`Queued`,
`Downloading`, `Checking`, `Importing`).

The queue is a vertical list of surface rows (`download-row`), each with file name, a status pill
(`accent` active, `gold` awaiting confirmation, `aqua` succeeded, danger-soft failed), a
`numeric-xs` meta line (`FORMAT · size · peer · bitrate`), a determinate progress bar using the
upload progress tokens (§7.8) while active, the advisory warning line in `accent.gold.400` with
`Add anyway` (primary) and `Discard` (ghost), a one-line failure in `semantic.danger` with `Retry`,
or the success line (`Added to library` / `Already in library`) with `Open track`. Empty states
and banners reuse §7.12 and the error banner; no helper sentence is added. All colours, spacing,
radii, type and motion come from existing tokens; no token was added.

---

## 8. Token mapping

The renderer imports `packages/design-tokens/dist/tokens.css` once, at the app root, and reads the
custom properties from the generated file. A component uses the semantic token — never a
primitive, never a literal.

| Token | CSS custom property | Where the renderer uses it |
| --- | --- | --- |
| `color.surface.canvas` | `--color-surface-canvas` | route background, Now Playing base, gate backdrop |
| `color.surface.default` | `--color-surface-default` | sidebar, cards, table body |
| `color.surface.raised` | `--color-surface-raised` | hovered rows, menus, upload rows |
| `color.surface.overlay` | `--color-surface-overlay` | focused input, chip, opaque overlay fallback |
| `color.surface.sunken` | `--color-surface-sunken` | dock backing, inset wells |
| `color.surface.selected` | `--color-surface-selected` | selected rows |
| `color.text.primary` / `secondary` / `tertiary` | `--color-text-primary` … | titles/values · metadata/nav · non-essential metadata |
| `color.text.quaternary` | `--color-text-quaternary` | non-text decoration only |
| `color.accent.berry.500` / `400` | `--color-accent-berry-500` … | primary fill/playhead/active rule · focus ring/hover icon |
| `color.text.on-accent` / `on-brand` | `--color-text-on-accent` … | label on solid berry fills · white label on `gradient.brand` |
| `color.semantic.danger` | `--color-semantic-danger` | destructive fill, field errors, failed upload rows |
| `color.border.subtle` / `control` | `--color-border-subtle` … | hairlines/dividers/card outlines · input outlines |
| `color.glass.fill` / `fill-strong` / `fallback` | `--color-glass-fill` … | floating dock · drawer/palette/modal/gate · opaque fallback |
| `color.glass.bg` / `bg-soft` / `stroke` / `highlight` | `--color-glass-bg` … | secondary buttons/inputs/badges, glass borders/inset highlight |
| `gradient.brand` / `brand-soft` / `vivid` / `warm` / `text` / `sheen` | `--gradient-brand` … | primary fill · accent/ambient backdrops · large display text · highlight |
| `gradient.lyric-fade` | `--gradient-lyric-fade` | vertical edge fade mask of the Now Playing lyric viewport (`mask-image`) |
| `glass.blur-sm` / `md` / `lg`; `glass.saturate` / `saturate-soft` | `--glass-blur-sm` … | compact floating controls · dock · drawer/palette/modal/gate recipes |
| `color.artwork.1`–`6` | `--color-artwork-1` … | cover placeholder picks deterministically (flat tile) |
| `radius.xs` / `sm` / `md` / `lg` / `xl` / `2xl` / `pill` | `--radius-xs` … | 6 / 10 / 14 / 20 / 26 / 34 / 999 |
| `space.4` | `--space-4` | cell padding, button padding-x, grid gap |
| `typography.display-*` / `title-*` / `body-*` / `label-*` / `numeric-*` | `--typography-*`, `.t-*` | type roles from §3; `numeric-*` is mono tabular |
| `shadow.1` / `2` / `3` / `pop` | `--shadow-1` … | menus · toast/dock · drawer/modal · palette/gate |
| `shadow.glow-berry` / `glow-iris` | `--shadow-glow-berry` … | primary action/play glow and ambient artwork accents only |
| `motion.duration.instant` / `fast` / `base` / `slow` / `long` | `--motion-duration-*` | 120 / 200 / 320 / 520 / 880 ms (§6) |
| `motion.easing.standard` / `decelerate` / `accelerate` / `emphasized` / `out` / `spring` / `in-out` / `snap` | `--motion-easing-*` | motion roles in §6 |
| `size.control.md` (36) / `lg` (44) / `xl` (56) | `--size-control-md` … | input/button · primary CTA/album play · Now Playing play |
| `size.touch-target-min` (48) | `--size-touch-target-min` | hit area around transport, seek and row controls |
| `z.player-dock` / `z.now-playing` / `z.palette` | `--z-player-dock` … | floating layers per §5 |
| `layout.desktop.sidebar-width` (252) / `player-dock-height` (78) / `row-height-comfortable` (54) | `--layout-desktop-*` | shell and density per §4 |

Cover placeholders map to the flat `color.artwork.*` tokens; gradient/glass tokens style UI
accents and ambient layers, never cover placeholders. Artwork-derived ambient colour is runtime
data painted only behind content/scrim (§2.5), not a token mapping.

---

## 9. Iconography

- **Set:** [Lucide](https://lucide.dev) (ISC/MIT), vendored as SVG source in the renderer; no
  runtime download, no icon font.
- **Grid:** 24×24 viewBox, stroke only (`fill="none"`), `stroke="currentColor"`,
  `stroke-linecap="round"`, `stroke-linejoin="round"`.
- **Stroke:** rendered at 20 px, the painted stroke is **1.75 px**: the source `stroke-width` is
  **2.1** in the 24 viewBox (2.1 × 20/24 = 1.75). At 16 px use 2.625 and at 24 px use 1.75 in the
  24 viewBox to keep the painted stroke at 1.75 px. Never scale a 20 px icon by CSS transform to
  fake another size.
- **Sizes:** `size.icon.sm` 16 (inline with 11–13 px text), `md` 20 (default: nav, buttons, rows),
  `lg` 24 (player transport secondary), `xl` 32 (empty states).
- **Colour:** always `currentColor` from the surrounding text token. An icon never has its own
  colour except the playing indicator, the active nav rule and semantic status icons.
- **Exceptions, and why:** (1) the brand mark is a custom two-shape SVG filled from tokens
  (`gradient.brand` or `accent.berry.500`); (2) the play/pause glyph is a filled custom shape —
  Lucide's stroke triangle at 20 px reads light next to a 56 px gradient circle; (3) the 3-bar
  playing indicator is a CSS equaliser primitive, animated only while playback is active and
  static when paused/hidden/reduced-motion (it is not an icon); (4) the waveform is data, never
  an icon. Active states in floating controls may be filled + token-tinted, never colour-only.
- **Labels:** an icon-only control requires `aria-label`.
  A tooltip is a discovery aid for a **non-conventional** glyph only, ≤ 4 words, and never
  an explanation of the control (R2, `DESIGN.md` §7 copy budget). Conventional actions get no
  tooltip. In the sidebar, icon + label are always both present.

---

## 10. Artwork and assets

| Context | Size | Radius | Notes |
| --- | --- | --- | --- |
| Table row thumb | 40 (`size.artwork.thumb`) | `xs` 6 | square, `object-fit: cover` |
| Dock / upload row / review card | 56 (`size.artwork.row`) | `sm` 10 | |
| Album card | 168 (`size.artwork.card`) | `md` 14 | grid column, fluid to 200 |
| Album detail header | 204 (`size.artwork.detail`) | `lg` 20 | fixed, does not scale with viewport |

The API exposes one cover per track (`GET /tracks/{id}/cover`). The renderer decodes once, caches
the decoded bitmap, and downscales per target size in memory.
There is no size query parameter and no per-size request — the client owns rendering sizes.

**Fallback artwork:** a flat `color.artwork.1`–`6` tile — assigned by a stable hash of the album
or track id, so a given album always gets the same colour — plus a monogram: first grapheme of the
album title, uppercased, `font.display` 700, sized at 40 % of the tile, colour `text.secondary`,
optically centred. No icon inside the tile, no gradient, no pattern, no texture (R3).

**Ambient artwork colour:** for the *playing* track only, the renderer may derive 1–3 colours from
the decoded cover in canvas and set runtime ambient custom properties on background glow/ambient
layers behind content/scrim. It never tints, blurs, gradients or overlays the artwork itself and
never colours chrome text, controls, borders, focus or status; `color.artwork.*` is the fallback
when artwork is absent or extraction fails, and ambient loops pause with playback/window
visibility and stop under reduced motion.

**Rules:** no text baked into an image; no rounded corners, borders, shadows or overlays baked in
(the client clips and styles); 1:1 only, never cropped to a circle except the (rejected) avatar
case, which does not exist in this product; grayscale/duotone treatments are banned — the artwork
is the user's.

---

## 11. Definition of done for a new component

A component is not merged until all twelve are true.

1. **States:** rest, hover, focus-visible, pressed, disabled, loading (where applicable), empty,
   error — each rendered in Storybook.
2. **Token-only:** no hex, rgb/rgba, px length, ms, gradient, shadow, blur or `backdrop-filter` literal outside `tokens.css`. The lint
   rule passes with no suppression.
3. **Semantic wiring:** the component reads `component.*` tokens (or `color.*`, `gradient.*`,
   `glass.*`, `shadow.*` where no component token exists), never primitives directly; glass
   recipes use only the tokens in §2.5/§5 with the opaque fallback.
4. **Keyboard:** every interactive element is reachable and operable by keyboard, with a visible
   ring that is not clipped by `overflow: hidden`.
5. **Screen reader:** a name, a role, a state; `aria-live` only where a change must be announced;
   no announcement storms from progress ticks.
6. **Contrast:** every text/background pair it can produce is in the §2.3 table and passes, or the
   combination is explicitly forbidden in code (not just in the docs); glass text is checked over
   its scrim and with the opaque fallback.
7. **Reduced motion:** verified with the OS setting on; nothing disappears when durations are 0,
   and playback-linked ambient motion stops/pauses with playback and hidden windows.
8. **Zoom/text scale:** verified at 200 % browser zoom without clipping or overlap.
9. **Copy:** every string is in `en.json` (`i18n` from day one, `ARCHITECTURE.md` §10) and follows
   `DESIGN.md` §7 — no hard-coded English in the component.
10. **Golden test:** a Playwright screenshot of the state matrix from the desktop, committed
    with the theme pinned; diffs require an explicit update commit.
11. **Docs:** the component's row in this section is updated if anatomy, sizes or states changed —
    the same PR, because a design system that lags the code is just a colour palette.
12. **Conforms to R1–R5** (`DESIGN.md` §1.1, Afterglow policy): gradients/glass/glow only from
    tokens and only where they carry hierarchy/state/playback — glass only on floating layers
    over a scrim with an opaque fallback, never on rows/content; gradient text only large;
    ambient motion pauses with playback/hidden window and stops under reduced motion; no helper
    text, subtext or explanatory paragraph on screen; every visible string within the §7 copy
    budget; one accent and one filled primary per screen; icon-only with an accessible name where
    the action is conventional.

---

## 12. Changing the system

- New token: add to `tokens.json`, rebuild, use it. No ADR.
- Rename or remove a token: ADR + codemod + a release note, because the shipped renderer consumes
  it. Restoring a previously removed token group also needs an ADR: v2.0.0 restored `gradient` and
  added `glass`/glow/motion under [ADR-0030](../docs/adr/0030-afterglow-visual-language.md).
- New component: proposal in an issue with the anatomy drawn in ASCII, then the §11 checklist.
- New colour, radius, duration or spacing step: needs a stated use case that the existing scale
  cannot express. "It looked better" is not one; `space.5` is not a rounding error to fix.
- Escape hatches (`platform.*` in `tokens.json`) are for genuine platform differences only, and
  every addition must be justified in this file's §8. There is currently one: `platform.desktop`
  (density, scrollbar, navigation shape: persistent sidebar + floating glass dock + full-screen
  Now Playing).
