# 0009 — Design token pipeline

- **Status:** Accepted (2026-12-05); amended 2026-12-06 (second token output) and 2026-12-14 (Android client removed) and 2026-12-23 (Afterglow gradient/glass/motion tokens restored)
- **Date:** 2026-12-05
- **Affects:** `packages/design-tokens`, `apps/desktop`, `design/`

> **Amendment (2026-12-23):** **`gradient` is restored and `glass`, glow shadows, display/UI/mono
> font roles, expanded motion and larger radii ship in `tokens.json` v2.0.0.**
> [ADR-0030](0030-afterglow-visual-language.md) replaced the v1.2.0 restraint policy (R3/R4 in
> `design/DESIGN.md`) and restores tokenised gradients plus the new token groups; the single-source
> DTCG pipeline, alias resolution, generated `packages/design-tokens/dist/tokens.css` and
> `tokens.json`, and the `pnpm tokens` diff gate are unchanged. The paragraphs below describe the
> pipeline as first accepted; the v1.2.0 removal recorded in the negative consequences is
> superseded by this amendment.

> **Amendment (2026-12-14):** **the second artefact is removed with the Android client.**
> [0023](0023-desktop-only-client.md) deleted `apps/mobile`, so `pnpm tokens` writes only
> `packages/design-tokens/dist/tokens.css` and `tokens.json`. The pipeline decision — one DTCG
> source and regenerated, committed artefacts — is unchanged; the 2026-12-06 amendment below is
> the dated record of the second output while it existed.

> **Amendment (2026-12-06):** **the second artefact is `apps/mobile/src/design/tokens.g.ts`, not
> `lib/src/tokens.g.dart`.** The Decision, the options table and the Follow-up below name Dart and
> a `BerryTokens`/`ThemeData` assembly because that was the client when the pipeline was chosen;
> [0018](0018-react-native-client.md) replaced the Flutter client, and the Flutter theme file this
> ADR lists as a follow-up (`apps/mobile/lib/theme/app_theme.dart`) was deleted with it. `pnpm
> tokens` now writes `packages/design-tokens/dist/tokens.css` for the desktop app and
> `apps/mobile/src/design/tokens.g.ts` for the client, from the same resolved values; `pnpm verify`
> diffs both, and it is the only rebuild-and-diff: there is no separate `tokens:check` job. The
> React Native equivalent of the theme assembly is
> `apps/mobile/src/design/theme.ts`, and the generator is the repository's own
> `packages/design-tokens/scripts/generate-tokens.mjs` — Style Dictionary is named in the options
> table but is not a dependency. Everything else holds: one DTCG source, committed artefacts, a
> diff that fails the build when they go stale, and no raw value in a component (asserted by
> `apps/mobile/src/design/no-raw-values.test.ts`).

## Context

The desktop app is web technology (CSS); the Android app is Compose/Material 3 via Flutter.
Left alone, they will diverge: a `#F0478B` in one, a `Colors.pink.shade400` in the other, 14px
here, 16sp there. The result reads as two products by two teams — which is fatal for a product
whose entire pitch is "your library, everywhere".

The design work also needs a spec that a designer (or an AI agent) can read without opening
either codebase: hence `design/tokens.json` as a human-reviewable, tool-friendly document.

## Options considered

| Option | Pros | Cons |
| --- | --- | --- |
| **A. DTCG `tokens.json` → Style Dictionary → `tokens.css` (custom properties) + `tokens.g.dart` (ThemeExtension)** | One source; both platforms generated; reviewable diff; standard format; no runtime dependency | A codegen step; Dart ThemeExtension boilerplate; tokens cannot express layout composition, only values |
| B. Tailwind config as the source, duplicated by hand in Dart | Fast for the desktop | Two sources of truth; the duplication is invisible until it drifts |
| C. Figma variables + Tokens Studio as the source | Designer-friendly, real design workflow | Requires Figma; the repo becomes dependent on an external tool for a build artefact; JSON export still needed |
| D. Material Theme Builder / Material You dynamic colour | Native feel on Android | Dynamic colour would make the Android app look nothing like the desktop app; brand consistency lost by design |
| E. No tokens, just styles per platform | Zero tooling | Guaranteed drift; every colour change is a scavenger hunt |

## Decision

**`design/tokens.json` (DTCG format) is normative. `packages/design-tokens` builds two
artefacts: `dist/tokens.css` with CSS custom properties for the desktop app, and
`lib/src/tokens.g.dart` with a `BerryTokens extends ThemeExtension<BerryTokens>` for Flutter.
Both are generated at build time and committed so a fresh clone builds without codegen.**

Rules:

- Semantic tokens only in components: a component may reference `color.surface.raised` or
  `component.button.primary.bg`, never a raw hex or a primitive ramp entry.
- Primitives (`color.accent.berry.500`) exist for the token file itself and for data
  visualisation, not for ad-hoc styling.
- Tailwind is configured to *consume the CSS variables* (`colors: { berry: 'var(--color-accent-berry-500)' }`),
  not to define a second palette.
- Flutter's `ColorScheme` is populated **from** `BerryTokens`; Material defaults are overridden
  rather than mixed in. Where Material has no equivalent (waveform, upload progress), the
  extension provides it.
- Platform differences are explicit tokens/notes (`platform.desktop.density`,
  `platform.mobile.min-target`), not silent deviations.
- A `tokens:check` CI job rebuilds and fails on diff, so the generated artefacts cannot rot.

## Consequences

**Positive**
- Changing the brand colour is one line in one reviewed file, plus a regeneration.
- A design review can read the numeric spec without knowing CSS or Dart.
- Golden tests in Flutter and visual snapshots in Electron both key off the same values.

**Negative / accepted costs**
- Codegen adds a step to the loop; mitigated by committing artefacts and a watch mode.
- DTCG is a draft spec; the generator handles it without a separate Style Dictionary dependency,
  but exotic types (shadows with multiple layers, gradients, glass recipes) need custom
  transforms. Gradients were removed in tokens v1.2.0 by the restraint policy (`design/DESIGN.md`
  R3) and restored in v2.0.0 by [ADR-0030](0030-afterglow-visual-language.md); `gradient` and
  `shadow` are the exotic types the pipeline resolves today.
- `ThemeExtension` requires `copyWith`/`lerp` boilerplate; generated, so only reviewed once.

**Follow-up**
- `pnpm --filter @berrydisco/design-tokens build` and `:watch`.
- Flutter theme assembly in `apps/mobile/lib/theme/app_theme.dart` maps tokens → `ThemeData`.
  **Withdrawn (2026-12-06):** the file went with the Flutter client; the client's mapping lives in
  `apps/mobile/src/design/theme.ts` ([0018](0018-react-native-client.md)).
- Document in `design/DESIGN_SYSTEM.md` §7 how each token maps on both platforms.
- A light theme is explicitly deferred (M3+); the surface ramp is designed to invert, and
  semantic names avoid "dark"/"light" in favour of `canvas`/`raised`/`overlay`.

## Revisit if

A designer joins with a Figma-based workflow (then Figma variables become a *source that exports*
this JSON, keeping the same pipeline), or a third platform (web) appears and needs the same
tokens — which the CSS artefact already serves.
