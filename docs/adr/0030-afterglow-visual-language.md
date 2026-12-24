# 0030 — Afterglow visual language

- **Status:** Accepted (2026-12-23)
- **Date:** 2026-12-23
- **Deciders:** owner
- **Affects:** `design/tokens.json`, `packages/design-tokens/dist`, `design/DESIGN.md`, `design/DESIGN_SYSTEM.md`, `design/mockup.html`, `design/redesign-v2.html`, `docs/ARCHITECTURE.md`, `docs/qa/TESTING.md`, `CHANGELOG.md`
- **Replaces:** `design/DESIGN.md` §1.1 R3 (`No gradients, no glows, no sparkle`) and R4 (`Calm by subtraction`) from the v1.2.0 restraint policy
- **Amends:** [ADR-0009](0009-design-token-pipeline.md) — restores `gradient` and adds `glass`, glow/shadow recipes, display/UI/mono font roles, five-step motion and larger radii in `tokens.json` v2.0.0; the single-source DTCG pipeline is unchanged
- **Supersedes:** nothing; the design token pipeline stands

## Context

`design/tokens.json` v1.3.0 is the renderer's single visual source. The v1.2.0 restraint policy
(`design/DESIGN.md` §1.1 R3/R4) removed gradients, glow and accent shadows, left one small berry
accent on a near-black canvas, and kept motion short and free of ambient loops. The desktop
client therefore opens on the tracks table (`/` redirects to `/tracks`), the player is an 88 px
bar, and the visual hierarchy is carried almost entirely by type and hairlines.

`design/redesign-v2.html` is the owner's interactive Afterglow proposal, built against the same
API and data model: a deep ink palette with berry, iris, aqua and gold accents; ambient colour
taken from the playing artwork; a Home landing at `/`; a floating glass player dock that expands
into a full-screen Now Playing overlay; an upload/importer drawer; and a command palette on
`⌘K`/`Ctrl+K`. Implementing it requires reversing R3/R4, restoring gradient/glow tokens and
adding glass, display/UI/mono font roles and longer ambient motion tokens.

The decision is hard to reverse because the shipped renderer consumes the generated CSS and
existing visual baselines and component specs key off the token names. It changes design
policy and tokens only: no API, OpenAPI document, database schema, worker or playback state
machine changes.

## Options considered

| Option | Pros | Cons |
| --- | --- | --- |
| **A. Keep the flat restraint policy (R3/R4)** | Maximum simplicity; flat surfaces are cheap to render and trivially consistent; no glass fallback, contrast-over-backdrop or ambient motion maintenance | The owner rejects the result as flat and monochrome: no Home, no artwork presence, an 88 px bar for the product's central moment, no command palette, and no visual reason to linger |
| **B. Adopt Afterglow depth and motion with token guardrails (chosen)** | Restores hierarchy and artwork presence; glass, gradients, glow and ambient motion are bounded by tokens, scrim/fallback and motion-pause rules; reuses existing API and semantic token names; one Home + one overlay model | Glass costs GPU and needs an opaque fallback; gradients/glow must stay off dense rows; ambient animation requires playback-pause and reduced-motion handling; contrast audits and visual baselines must be re-run |
| **C. Full expressive theming (artwork-tinted chrome, unrestricted glass/glow)** | Strongest per-album identity; least restrictive for component authors | Text contrast becomes a function of cover art; fixed ink palette and accessible contrast are lost; performance and review cost grow without a ceiling |

## Decision

**Adopt the Afterglow visual language in `design/tokens.json` v2.0.0 (deep ink, artwork-derived
ambient colour, token-only gradients/glass/glow and purposeful motion), replacing DESIGN.md §1.1
R3/R4 and restoring the gradient/glass/glow token families by ADR, with no backend or API
change.** We accept the GPU, contrast-audit and test-baseline costs in exchange for a Home,
player and library with hierarchy and identity.

The policy is normative in `design/DESIGN_SYSTEM.md` and `design/DESIGN.md` §1.1:

- **Deep ink palette and artwork ambient colour.** Surfaces are `surface.canvas`
  through `surface.overlay`; accents are berry, violet/iris, aqua/teal, blue, gold and
  lime with semantic success/warning/danger/info. Ambient colour is derived at runtime from the
  *playing* cover and used only behind content on ambient glow/background layers; it never tints
  the artwork itself, chrome text, controls, focus or status.
- **Gradients, glass and glow only from tokens.** `gradient.brand` (primary buttons/play, white
  `on-brand` ≥ 5.55:1 across its stops), `gradient.vivid` (accents/large display), `gradient.warm`,
  `gradient.text` (large display headings only), `gradient.brand-soft` and `gradient.sheen`;
  `color.glass.*` + `glass.blur-sm|md|lg` + `glass.saturate*`; `shadow.1|2|3`, `shadow.pop` and
  `shadow.glow-berry|glow-iris`. No raw hex/rgb/rgba/gradient/blur value in component code.
- **Glass belongs to floating layers.** The player dock, Now Playing compact controls, importer
  drawer, command palette, modal and server gate are the only glass surfaces; at most 3–4 glass
  layers are visible at once. Every glass layer sits over a `color.scrim.*` or opaque surface and
  has an opaque fallback (`color.glass.fallback` / `surface.overlay`) when `backdrop-filter` is
  unsupported. Glass is never used on table rows, cards, body content or inline controls.
- **Motion with purpose.** Tokens are 120/200/320/520/880 ms with standard/decelerate/accelerate/
  emphasized plus out/spring/in-out/snap easings. Motion orients (route/overlay transitions),
  confirms (hover/press/toggles/toasts) or accompanies playback (vinyl rotation, progress ring,
  playing equaliser, ambient glow breathing). Ambient motion runs only while audio plays, pauses
  when playback pauses or the window is hidden, and stops under `prefers-reduced-motion: reduce`
  (all durations resolve to 0 ms). Only transform and opacity animate; no layout or shadow
  keyframes.
- **Typography and layout.** `font.display` Bricolage Grotesque for titles/hero, `font.ui` Inter
  for controls/body/labels, `font.mono`/legacy `numeric` JetBrains Mono for tabular numbers;
  new display/title scale and `numeric-sm`/`numeric-xs`; radii 6/10/14/20/26/34/pill; desktop
  layout 252 px sidebar, 60 px topbar, 54 px comfortable/42 px compact rows, 78 px floating dock
  inside a 92 px clearance. The desktop router serves Home at `/`; `/tracks` remains addressable
  and all existing routes stay. Now Playing and the command palette (`Ctrl/Cmd+K`) are overlays,
  not routes; the upload drawer becomes the Importer drawer.
- **Accessibility guardrails.** Text/background pairs are computed from the current palette
  (`DESIGN_SYSTEM.md` §2.3, `DESIGN.md` §8.1); glass text is measured over the scrim composite
  and audited with axe per screen; gradient text is restricted to large headings; white on plain
  berry fills and `text.primary` on berry fills stay forbidden; state is never colour-only; focus
  ring, 48 px hit areas, keyboard paths and reduced motion remain mandatory.
- **No backend or API change.** OpenAPI, contracts, routes, schema, worker and playback state
  are untouched. `design/mockup.html` is replaced by a copy of the curated `design/redesign-v2.html`
  prototype; `design/redesign-v2.html` remains as the proposal artifact.

## Consequences

**Positive**
- One token source now covers gradients, glass, glow, display/UI/mono fonts, five motion
  durations and the larger radius ramp; components still consume semantic/component tokens.
- Home at `/` gives the library a landing that answers "what do I play now?" while `/tracks`
  stays one click away; the floating dock/Now Playing overlay makes playback the central surface.
- All v1.x semantic and component token names remain valid (`tokens.json` $changelog); generated
  artefacts are rebuilt from the source and `pnpm tokens` keeps them verifiable.
- Accessibility guardrails (scrim, opaque fallback, large-only gradient text, reduced motion,
  computed contrast evidence) are explicit rather than aesthetic preferences.

**Negative / accepted costs**
- `backdrop-filter` costs GPU on low-end hardware and needs a fallback; the layer budget (3–4
  visible) and opaque `@supports not` path are constraints every glass component must honour.
- Contrast over translucent layers depends on the scrim/fallback; only the composite pairs in
  `DESIGN_SYSTEM.md` §2.3 are pre-verified, and each screen still needs its axe run.
- Ambient loops and spring/out easings add motion QA surface: playback pause, hidden window and
  reduced motion must be tested; skeleton/indeterminate loops remain banned.
- The existing four Playwright visual baselines (already stale against the bundled Bricolage
  face, TESTING §7.3) do not represent the Afterglow layout; re-taking them needs the owner's
  composited window ([ADR-0020](0020-e2e-without-visible-windows.md)). The prototype also
  estimates roughly +14 KB gzip CSS for the added recipes.
- The proposal's light-theme variant is not included; `berry-dark` remains the only theme.

**Follow-up work**
- Renderer phases from `design/redesign-v2.html` §07: shell/Home/Now Playing/palette, library
  primitives, flows/data surfaces, then contrast/axe/keyboard/reduced-motion QA and visual
  baselines.
- Update `docs/qa/TESTING.md` visual-baseline notes when the renderer adopts the new tokens and
  keep `DESIGN.md` §4 inventory, `DESIGN_SYSTEM.md` component specs and `docs/ARCHITECTURE.md` §8
  in sync with shipped behaviour.
- Keep `design/tokens.json` normative: any future removal or rename of a token still needs its
  own ADR and codemod.

## Revisit if

Glass or ambient motion misses the desktop performance target on the owner's hardware, axe
reports contrast failures over glass that the scrim/fallback cannot fix, or a light theme is
requested (the semantic ramp is named so it can be inverted). Revisit the glass layer budget if
more than 3–4 layers are ever visible together, and re-open the palette if real artwork
extraction proves unreliable or distracting during daily use.
