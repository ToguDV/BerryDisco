# 0018 — React Native client: Expo, expo-router and a headless design gate

- **Status:** Superseded by [0023](0023-desktop-only-client.md)
- **Date:** 2026-12-06
- **Affects:** `apps/mobile`, `packages/design-tokens`, `scripts/generate-contract-types.ts`, CI
- **Supersedes:** [0016](0016-dart-client-generation.md) (Dart client generation)
- **Amends:** [0001](0001-monorepo-and-toolchain.md) (client languages), [0007](0007-client-state-and-offline.md) (Android stack), [0009](0009-design-token-pipeline.md) (second token output), [0010](0010-testing-and-ci-gates.md) (mobile gates)

> **Superseded (2026-12-14):** [0023](0023-desktop-only-client.md) removed the Android client and
> made BerryDisco desktop-only. This ADR is kept as the record of the React Native stack, its
> design gate and the guarantees it could not verify on this host; it is not a description of a
> supported client.

## Context

The Android client was Flutter: 216 Dart files, its own Dart test suite, a generated Dio client from
`docs/api/openapi.yaml`, a `BerryTokens` theme extension generated from `design/tokens.json`, and
`flutter analyze`/`flutter test`/`flutter build apk` as its gates. It worked, and the migration
described here is not a repair of a defect in it.

Three facts changed the balance:

1. **Two languages for one product.** The server, worker and desktop client are TypeScript.
   The mobile client was the only Dart code in the repository, so every contract change was
   implemented twice in two type systems, with two generators (ADR-0014 for TypeScript,
   ADR-0016 for Dart) and two token outputs (ADR-0009). The owner is one person maintaining all
   three clients.
2. **The desktop client already has the client conventions the repository asks for**: TanStack
   Query for server state, Zustand for ephemeral state, Zod at the boundary, tokens as CSS custom
   properties. A React Native client can follow the same conventions instead of translating
   Riverpod conventions into a second vocabulary.
3. **The design gate could not see the app.** `flutter test` proves behaviour, not pixels, and
   this host has no emulator. Moving to React Native makes `react-native-web` available, so the
   real components can be rendered in a headless Chromium at exactly 390 × 844 and compared with
   `design/mockup.html` — the normative visual reference — without an emulator or a device.

The constraints that mattered more than code style:

1. **No emulator, no heavy build on the host.** The verification story must be headless and
   cheap: Jest for behaviour, Playwright on the web build for the visual check. A Gradle build may
   run in CI, never as the local gate.
2. **One contract, one token source.** `docs/api/openapi.yaml` and `design/tokens.json` stay
   normative; the mobile client consumes generated artefacts from the same commands as the
   desktop, and CI diffs them.
3. **Security controls must remain assertable.** The Flutter client asserted its Android manifest,
   network-security config and extraction rules in `manifest_test.dart`. Whatever replaces it must
   keep those controls (cleartext denied, backups disabled, no deep links, no boot receiver) under
   a test, not under a paragraph.

## Options considered

| Option | Pros | Cons |
| --- | --- | --- |
| A. Keep Flutter, finish the milestones | Nothing to migrate; the client is proven; the APK build is known | Two languages and two contract generators forever; no pixel-level gate on this host; every shared decision is implemented twice |
| **B. Expo SDK 58 + expo-router + react-native-web for the gate** | One language; Expo's modules cover secure storage, SQLite, file system, document picker and audio; `expo export --platform web` renders the real components for Playwright; file-based routes give every screen a URL for a screenshot | Expo is a large dependency surface; the native project is generated (`expo prebuild`) and not committed; some native guarantees (foreground service, media notification) cannot be verified without a device |
| C. Bare React Native CLI | No Expo layer; full native control | Metro + pnpm + native linking is exactly the setup we do not want to own; no web target without hand-wiring `react-native-web`; more native code to write and none of it verifiable here |
| D. A PWA instead of a native app | No native modules | Contradicts PRODUCT_SPEC P4 (native clients first, CORS allow-list empty) and the streaming/background requirements; a browser cannot do the job the client exists for |

Option B won because it is the only one that satisfies both "one language" and "a real visual gate
without an emulator". Its costs are named in Consequences rather than hidden.

## Decision

**The Android client is an Expo (SDK 58) React Native app using expo-router, installed on its own,
with the same state and validation conventions as the desktop client.**

### Runtime and packages

| Concern | Choice | Why |
| --- | --- | --- |
| Navigation | `expo-router` (file-based, `app/` at the project root) | Every screen has a URL, which is what makes the screenshot harness possible; no second navigation table |
| Server state | `@tanstack/react-query` | Same library and cache model as the desktop renderer; `retry: false` by default because a retry is a decision (AC-05) |
| Ephemeral state | `zustand` | Same as the desktop; no provider tree for a player and an auth store |
| HTTP | `fetch` behind a hand-written `ApiClient` (`src/api/client.ts`) | The generated Dart client was replaced by generated types + one thin client: the 401/refresh rule, the timeout and the error mapping exist once and are unit-tested |
| Types | `openapi-typescript` → `packages/contracts/src/generated/openapi.d.ts` **and** `apps/mobile/src/api/schema.g.ts` | One command, two consumers (ADR-0014); the mobile file is committed and diffed |
| Tokens | the generator emits `apps/mobile/src/design/tokens.g.ts` instead of `tokens.g.dart` | One source (`design/tokens.json`), one command (`pnpm tokens`), both clients generated from the same resolved values (ADR-0009) |
| Secrets | `expo-secure-store` (Keystore-backed on Android) | The refresh token is the only secret at rest; the access token stays in memory (`TokenGate`) |
| Upload queue | `expo-sqlite`, one `upload_tasks` table, schema version 1 | The same durable queue and resume rules as the Flutter client; no ORM and no second migration tool |
| Playback | `expo-audio` behind the `AudioEngine` port | Official module, background audio, and `AudioSource.headers` — see "No loopback proxy" below |
| Icons | `lucide-react-native` over `react-native-svg` | The same Lucide set the desktop uses; no icon font (DESIGN_SYSTEM §9) |
| Tests | `jest-expo` + `@testing-library/react-native` | The only runner that can load React Native modules headlessly; domain tests are plain TypeScript |
| Design gate | `expo export --platform web` + Playwright at 390 × 844 | Renders the shipping components through `react-native-web`; one Chromium page, no emulator |

### Install layout

`apps/mobile` is **not** a member of the pnpm workspace. It has its own `pnpm-workspace.yaml`
(`packages: ["."]`, `nodeLinker: hoisted`) and its own lockfile, installed with
`pnpm --dir apps/mobile install`. Metro resolves packages by walking `node_modules`; a hoisted,
per-app install is the layout Expo supports without a custom resolver. The root `pnpm install`
cannot see or change it, exactly as it could not see the Flutter `pubspec`.

Consequences that follow from the layout:

- The app cannot `import` a workspace package, so its two cross-package artefacts are **generated
  files in its own tree**: `src/api/schema.g.ts` and `src/design/tokens.g.ts`, both written by
  root scripts and both diffed by `pnpm verify`.
- The root `tsconfig.json` excludes `apps/mobile/**`; the app is typechecked by its own
  `pnpm --dir apps/mobile typecheck`. The root ESLint config does lint it (syntax and TypeScript
  rules only, no React plugin).

### No loopback proxy

The Flutter player could not give `just_audio` a rotating bearer token, so it ran a loopback HTTP
proxy (`HttpServer.bind` on `127.0.0.1`) and allowed cleartext to loopback in
`network_security_config.xml`. React Native has no in-app TCP server, and `expo-audio` accepts
headers on a source, so the proxy is gone:

- the player loads `GET /tracks/{id}/stream` with `Authorization: Bearer …` in the source headers
  (`src/features/player/data/streamSource.ts`);
- cleartext is now denied everywhere, including loopback: the one exception in the old network
  config has no reason to exist;
- the trade-off is explicit: a plugin is given headers once, so a token that expires *during* a
  track cannot be swapped without reloading it. `PlayerMachine.retry()` re-resolves the source
  with a fresh token. The 900 s access lifetime bounds the exposure; a track longer than that can
  stop and be resumed with one tap.

### Security controls live in `app.config.js`, under a test

The native project is generated (`expo prebuild`), so the manifest is not committed. The controls
that used to be asserted from `AndroidManifest.xml` are now asserted from the Expo config by
`apps/mobile/src/design/appConfig.test.ts`:

| Control | Flutter (manifest test) | React Native (config test) |
| --- | --- | --- |
| Cleartext denied | `usesCleartextTraffic=false` + network-security XML | `android.usesCleartextTraffic: false`, and no loopback exception exists |
| Backups off | `allowBackup=false` + extraction rules | `android.allowBackup: false` |
| No boot receiver | `tools:node="remove"` on the plugin receiver | `android.blockedPermissions: ['RECEIVE_BOOT_COMPLETED']` |
| No deep links | no `VIEW` intent filter | no `scheme`, so prebuild adds no filter |
| Permission set | `uses-permission` list | `android.permissions`, asserted as an exact set |
| Canvas colour | theme resource | `backgroundColor` equals `color.surface.canvas` in a test |

The refresh token is the only secret at rest, in the Keystore; `AuthSession` deliberately has no
token field, and `TokenGate` is memory-only. That is unchanged from ADR-0004.

### Gates

| Gate | Command | Covers |
| --- | --- | --- |
| Types | `pnpm --dir apps/mobile typecheck` | `tsc --noEmit` over the app |
| Behaviour | `pnpm --dir apps/mobile test` | Jest: repositories, state machines, screens, design invariants |
| Design invariants | `pnpm --dir apps/mobile test` (`no-raw-values.test.ts`, `appConfig.test.ts`) | No colour/type literal outside the token generator; the Android controls |
| Visual | `pnpm --dir apps/mobile test:e2e:design` | Exports the web build, screenshots 17 states at 390 × 844 with a mocked server, and captures the four Android reference frames from `design/mockup.html` |
| Generated artefacts | `pnpm verify` | `contract:types` and `tokens` diffs include the mobile outputs (`src/api/schema.g.ts`, `src/design/tokens.g.ts`) |
| Native manifest | CI `manifest` job, **blocking**: `expo prebuild --platform android`, then `./gradlew :app:processReleaseManifest`, then `pnpm check:manifest` in `apps/mobile` | The merged manifest: cleartext denied, backups off, the exact permission set, only the launcher and the `DUMP`-guarded profile installer exported, the playback service present ([SECURITY](../SECURITY.md) §4.2) |
| Native compile | CI `apk` job, advisory (`continue-on-error`): `expo prebuild --platform android` then Gradle `assembleDebug`; `apk-release` adds R8 and resource shrinking | A compilable generated project and a debug APK; **not** exercised on this host, and nothing it uploads is signed for release |

## Consequences

- **ADR-0016 is superseded.** `swagger_parser`, `apps/mobile/lib/api/**`,
  `scripts/check-mobile-format.sh` and the Dart token output are deleted. The contract's other
  half is `openapi.d.ts` + `schema.g.ts`, both generated by `pnpm contract:types`.
- **The design gate is now pixel-visible.** A human compares `e2e/screens/NN-*.png` with
  `e2e/screens/reference-*.png`; the automated part asserts no crash, no horizontal overflow at
  390 dp, and the canvas background. Committing pixel baselines is deliberately not done: the
  reference is `design/mockup.html`, not a previous run of the app.
- **Web is a harness, not a target.** `react-native-web` exists to render screenshots and tests;
  no browser client ships (PRODUCT_SPEC P4). The web secret store is `localStorage` and is
  documented as harness-only.
- **Two Android guarantees are not verified on this host**: the upload foreground service (the
  queue is durable and resumes on launch, and `uploadKeepAlive.ts` is the seam a native
  implementation plugs into) and what the media notification actually shows.
  `setAudioModeAsync({ shouldPlayInBackground: true })` sets the global mode, and it is *not*
  enough on its own: Android stops the audio after about three minutes unless the player is
  registered with the media session, so `ExpoAudioEngine.replace()` calls
  `player.setActiveForLockScreen(true, metadata)` for every source that carries metadata and
  `clearLockScreenControls()` when the player stops or is released. The registration is asserted
  against a fake plugin in `src/features/player/data/expoAudioEngine.test.ts`; the notification,
  its artwork and the media buttons are unverified here. TESTING.md says so instead of claiming
  otherwise.
- **Hashing runs on the JS thread.** `sha256File` is an incremental pure-TypeScript SHA-256 over
  1 MiB windows with a yield between them; the Flutter client used an isolate. Large files will
  take longer than they did, and the progress row is what makes that visible. Moving it to a
  native streaming hash is a follow-up, not a silent assumption.
- **The SQLite round-trip is not run by Jest.** `expo-sqlite` has no Node driver, so the queue is
  tested through its row mapping and an in-memory implementation of the same contract; the real
  SQL path is exercised by the Android build/device, and TESTING.md §8 states the gap.
- **The mockup's "Connect / login" frame is two screens here**, following `DESIGN.md` §4/§5.1 and
  the behaviour the Flutter client shipped: `/connect` proves a server, `/login` authenticates.
  The frame is a composition, not a route. The same applies to the frame's offline-download pill
  and Details tab: both are M3/M4 surfaces and are not rendered in the MVP.
