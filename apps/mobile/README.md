# BerryDisco — Android client

Expo (SDK 58) + React Native client for the BerryDisco server: connect, sign in, browse, upload,
play, playlists and smart collections. This file is the practical guide; the contract is in
`docs/` and the decision that chose this stack is
[ADR-0018](../../docs/adr/0018-react-native-client.md).

## Install

`apps/mobile` is its **own pnpm workspace** with a hoisted `node_modules`, because Metro resolves
packages by walking the directory tree. The root install does not touch it and this install does
not touch the root lockfile.

```bash
cd apps/mobile
pnpm install
```

## Generate

Both generated files are committed and produced by the repository's root commands. Never edit
them by hand (AGENTS.md §2.9).

```bash
pnpm contract:types   # docs/api/openapi.yaml -> src/api/schema.g.ts (and packages/contracts)
pnpm tokens           # design/tokens.json    -> src/design/tokens.g.ts (and the desktop CSS)
```

`pnpm verify` at the repository root diffs both outputs, so a contract or token change that skips
regeneration is a red build.

## Run

From the repository root, one command brings up the backend and Metro:

```bash
pnpm dev:mobile      # Postgres + migrations + API + worker, then Metro
pnpm dev:stop        # stops the API and worker; the database container stays
```

Scan the QR with Expo Go on the same network. The address is already written: the script exports
`ADMIN_EMAIL`, `ADMIN_PASSWORD` and `http://<host-lan-ip>:8080` as dev defaults, the app fills both
forms and signs itself in, once per launch
([`src/core/config/devDefaults.ts`](src/core/config/devDefaults.ts)). Without an
`ADMIN_PASSWORD` in `.env` the forms arrive empty and Connect takes `http://<host-lan-ip>:8080`
(`pnpm dev:stack` prints the LAN URL). If the terminal draws Expo's block-glyph QR with seams,
`pnpm dev:qr` prints the same URL as a QR made of cell backgrounds, which does not depend on the
font (it needs `python3` with the `qrcode` package). The script reuses anything already running, applies pending
migrations, and leaves the API and worker detached, so closing Metro does not cancel an import.
Without Expo Go, build the native client instead (JDK 17/21 and `ANDROID_HOME` set):

```bash
pnpm --dir apps/mobile prebuild:android
pnpm --dir apps/mobile android
```

## Verify

No emulator is used. Three of the gates are headless and local:

```bash
pnpm typecheck                 # tsc --noEmit
pnpm test                      # jest-expo: 53 suites — repositories, state machines, i18n, screens, design invariants
pnpm test:e2e:design           # exports the web build, then screenshots every screen
pnpm test:e2e:reference        # captures the four Android frames from design/mockup.html
```

`test:e2e:design` writes `e2e/screens/NN-*.png` (the app) and `e2e/screens/reference-*.png` (the
mockup), both at 390 × 844 and 2× density. Compare them side by side; the automated part asserts
that the screen renders, that nothing overflows horizontally at 390 dp, and that the background is
the canvas token. The first run needs a browser: `pnpm exec playwright install chromium`.

The fourth gate needs a JDK and writes the generated native project. Order matters — `check:manifest`
reads AGP's **merged** manifest, never the file `expo prebuild` writes:

```bash
pnpm exec expo prebuild --platform android --no-install
(cd android && ./gradlew :app:processDebugManifest --no-daemon)
pnpm check:manifest        # permissions, exports, cleartext, backups (SECURITY.md §4.2)
cd android && ./gradlew assembleDebug   # the compile, if you have the Android SDK
```

`android/` is generated and gitignored: `app.config.js` is the authority for the manifest and its
security controls; [`src/design/appConfig.test.ts`](src/design/appConfig.test.ts) asserts the
config, and [`scripts/check-generated-manifest.mjs`](scripts/check-generated-manifest.mjs) (driven by
[`src/design/manifestScript.test.ts`](src/design/manifestScript.test.ts)) asserts the merged output.
In CI the `manifest` job is blocking and the two `assemble*` jobs are advisory
(`.github/workflows/ci.yml`, [`docs/ops/CI_CD.md`](../../docs/ops/CI_CD.md) §4); the signed
release APK is built by the tag-only `android-package` job. A signed `assembleRelease` has run
green from a development host (2026-12-09, JDK 21), with `apksigner` reporting the upload
certificate — but no emulator or device runs here, so on-device behaviour stays unverified
([`docs/qa/TESTING.md`](../../docs/qa/TESTING.md) §8.4).

## Copy

Every user-visible string is in [`src/i18n/en.json`](src/i18n/en.json) and read through
`t('dotted.key', params)` from [`src/i18n/index.ts`](src/i18n/index.ts). There is no provider and no
locale switching: English is the only locale at MVP, so a second one is a file, not a refactor
([`docs/ARCHITECTURE.md`](../../docs/ARCHITECTURE.md) §10). `pnpm test` fails on a missing key and on a literal left in a
translated folder ([`src/i18n/i18n.test.ts`](src/i18n/i18n.test.ts)).

## Layout

| Path | Owns |
| --- | --- |
| `app/` | expo-router routes: `(tabs)` shell, detail routes, `player`, `upload`. One file per URL, which is what the screenshot harness navigates by. |
| `src/api/` | `schema.g.ts` (generated, never edited), the one `ApiClient`, the hand-written `SmartRule` codec. |
| `src/core/` | Server origin, in-memory token gate, keystore-backed secret store and device id, error taxonomy and copy, the single failure surface, cover art, codec allow-list. |
| `src/design/` | `tokens.g.ts` (generated), `theme.ts` (the only token→React Native adapter), and the shared components. |
| `src/i18n/` | `en.json`, the one string table, and `t()` — see Copy above. |
| `src/features/<name>/` | `data` (repository over `ApiClient`), `domain` (entities and pure logic), `presentation` (hooks, Zustand stores, screens). |
| `e2e/` | Playwright config, the mocked server, the screenshot specs. |
| `scripts/` | `check-generated-manifest.mjs` (the merged-manifest gate, `pnpm check:manifest`), `apply-release-signing.mjs` (`pnpm signing:release`: wires the upload keystore from `android/key.properties` into the generated `build.gradle` for the release APK CI ships), their fixtures under `scripts/__fixtures__/`, and `serve-web.mjs` (static SPA server for the exported web build: harness only, not shipped). |

Features: `auth`, `library`, `player`, `playlists`, `settings`, `telemetry`, `upload`.

## Player

`src/features/player/domain/playerMachine.ts` owns the queue and the transport and is covered by
the state-machine tests; `data/expoAudioEngine.ts` is the only file that imports `expo-audio` and
it receives `{uri, headers}` from `data/streamSource.ts`, so the bearer token never appears in a
URL. There is no loopback proxy (ADR-0018). A token that expires mid-track is recovered by
`retry()`, which re-resolves the source.

## Not verified on a development host

Named here so nobody has to guess ([`docs/qa/TESTING.md`](../../docs/qa/TESTING.md) §8.4 has the table
and the reasons):

- **The upload foreground service.** Not implemented as a native service; `uploadKeepAlive.ts` is
the seam. What does work is the queue behind it: it is durable in SQLite and **resumes at launch**
([`app/_layout.tsx`](app/_layout.tsx) pumps `uploadsController()` once per signed-in session), and
[`src/features/upload/domain/upload_queue_resume.test.ts`](src/features/upload/domain/upload_queue_resume.test.ts)
proves the second engine starts at the persisted offset. The shell's own test,
[`__tests__/rootLayout.test.tsx`](__tests__/rootLayout.test.tsx), runs in `pnpm test` and is kept
outside `app/` on purpose: `expo-router` bundles every file under `app/`, so a test there breaks
the Android bundle (`__tests__/routeTree.test.ts` is the gate).
- **The media notification and lock-screen transport.** `configureBackgroundAudio()` sets
`setAudioModeAsync({ shouldPlayInBackground: true, interruptionMode: 'doNotMix' })`, and
`ExpoAudioEngine.replace()` calls `setActiveForLockScreen(true, metadata)` for each source's
lifetime — without that registration Android stops the audio after about three minutes in the
background. The calls are asserted against a fake plugin; the session itself needs a device.
- **The `expo-sqlite` round-trip.** The driver has no Node implementation, so the queue is tested
through its row mapping and an in-memory implementation of the same contract.
- **The audio decoder.** Buffering, audio focus and interruptions need a real decoder.
