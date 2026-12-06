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

## Verify

No emulator is used. These are the gates:

```bash
pnpm typecheck                 # tsc --noEmit
pnpm test                      # jest-expo: repositories, state machines, screens, design invariants
pnpm test:e2e:design           # exports the web build, then screenshots every screen
pnpm test:e2e:reference        # captures the four Android frames from design/mockup.html
```

`test:e2e:design` writes `e2e/screens/NN-*.png` (the app) and `e2e/screens/reference-*.png` (the
mockup), both at 390 × 844 and 2× density. Compare them side by side; the automated part asserts
that the screen renders, that nothing overflows horizontally at 390 dp, and that the background is
the canvas token. The first run needs a browser: `pnpm exec playwright install chromium`.

A native build is the only thing these gates do not do. When the Android SDK and JDK 21 are
available:

```bash
pnpm exec expo prebuild --platform android --no-install
pnpm check:manifest        # permissions, exports, cleartext, backups (SECURITY.md §4.2)
cd android && ./gradlew assembleDebug
```

`android/` is generated and gitignored: `app.config.js` is the authority for the manifest and its
security controls, and `src/design/appConfig.test.ts` asserts them.

## Layout

| Path | Owns |
| --- | --- |
| `app/` | expo-router routes: `(tabs)` shell, detail routes, `player`, `upload`. One file per URL, which is what the screenshot harness navigates by. |
| `src/api/` | `schema.g.ts` (generated, never edited), the one `ApiClient`, the hand-written `SmartRule` codec. |
| `src/core/` | Server origin, in-memory token gate, keystore-backed secret store and device id, error taxonomy and copy, the single failure surface, cover art, codec allow-list. |
| `src/design/` | `tokens.g.ts` (generated), `theme.ts` (the only token→React Native adapter), and the shared components. |
| `src/features/<name>/` | `data` (repository over `ApiClient`), `domain` (entities and pure logic), `presentation` (hooks, Zustand stores, screens). |
| `e2e/` | Playwright config, the mocked server, the screenshot specs. |
| `scripts/serve-web.mjs` | Static SPA server for the exported web build (harness only, not shipped). |

Features: `auth`, `library`, `player`, `playlists`, `settings`, `telemetry`, `upload`.

## Player

`src/features/player/domain/playerMachine.ts` owns the queue and the transport and is covered by
the state-machine tests; `data/expoAudioEngine.ts` is the only file that imports `expo-audio` and
it receives `{uri, headers}` from `data/streamSource.ts`, so the bearer token never appears in a
URL. There is no loopback proxy (ADR-0018). A token that expires mid-track is recovered by
`retry()`, which re-resolves the source.

## Not verified on a development host

Named here so nobody has to guess: the upload foreground service (the queue is durable and
resumes on launch; `uploadKeepAlive.ts` is the seam) and the media notification/lock-screen
controls (configured through `setAudioModeAsync`). Both require a device or an emulator. See
[`docs/qa/TESTING.md`](../../docs/qa/TESTING.md) §8.
