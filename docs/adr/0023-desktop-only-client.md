# 0023 — Desktop-only client: remove the Android client

- **Status:** Accepted
- **Date:** 2026-12-14
- **Deciders:** owner
- **Affects:** `apps/mobile` (removed), `.github/workflows`, `docs/`, `design/`
- **Supersedes:** [0018](0018-react-native-client.md) (React Native client)
- **Amends:** [0001](0001-monorepo-and-toolchain.md) (client languages), [0007](0007-client-state-and-offline.md) (mobile stack and offline queue), [0009](0009-design-token-pipeline.md) (second token output), [0010](0010-testing-and-ci-gates.md) (mobile gates)

## Context

The repository shipped two clients: the Electron desktop app and an Android app in `apps/mobile`
(Expo SDK 58, React Native, expo-router). The Android client was a second product surface with its
own pnpm workspace and lockfile, its own Jest suite, a React Native token output and contract
schema, a headless design gate (`expo export --platform web` plus Playwright at 390 × 844), two
Gradle jobs for the merged manifest, two APK compile jobs, a keystore-signed release asset, and an
audit workspace of its own. At removal it was 320 tracked files.

The Android-only guarantees were never observed on hardware. The owner deferred a physical device
on 2026-12-10: the upload foreground service, its media notification, the background cut-off, the
`expo-sqlite` driver round-trip and an offline playlist replay were written and tested against
in-memory doubles, but no document claimed them as tested. The client also carried the only
offline download manager and the only offline mutation queue in the product.

On 2026-12-14 the owner decided that Android is no longer supported. The product has one client:
the Electron desktop app. A browser client is not part of this change: it would need its own ADR
because it changes the CORS and authentication boundary (`PRODUCT_SPEC.md` P4).

## Options considered

| Option | Pros | Cons |
| --- | --- | --- |
| A. Keep the Android client | Listening and upload away from the desk; the mobile work stays shipped | Two surfaces to maintain; a second lockfile, token output, contract output and audit workspace; Gradle and APK jobs in CI; a release asset that needs a keystore; Android-only guarantees that cannot be verified on this host |
| B. Remove the Android client and ship desktop only | One client, one toolchain, one test runner, one audit workspace; CI loses the Gradle/APK chain; the release loses the signing dependency; every remaining guarantee is verifiable | No phone client; the offline downloads, the offline playlist queue and the 390 × 844 design gate are removed; the mobile history stays only in git and the changelog |
| C. Keep only the Expo web export as a browser client | Reuses the React Native screens; the design gate already renders them | It is not a removal: it needs web auth (no `expo-secure-store`), a CORS allow-list, a real file picker and a hosting decision; none of that is approved, and a browser UI is a product scope change |
| D. Keep the code but stop building and releasing it | Reversible without a rebase | Dead code still installs, still audits and still drifts; a dead client is worse than no client because nothing proves it works |

## Decision

BerryDisco ships one client, the Electron desktop app. The Android client, its workspace, its CI
jobs, its release asset and every document that describes it as a supported surface are removed.
`android` remains a legal value in the `platform` and `source` wire enums because refresh-token rows
and play events already store it; removing the value would break stored data and the contract
without gaining anything.

## Consequences

**Positive**

- One client surface: one UI, one test runner, one set of design mappings, one release path.
- `pnpm verify` no longer diffs generated files in a workspace the root install cannot see; the
  audit gate audits one workspace.
- CI loses `mobile`, `manifest`, `apk`, `apk-release` and `android-package`, the Gradle cache, the
  JDK setup and the keystore secrets. A release no longer depends on `ANDROID_KEYSTORE_*`.
- The release delivers only what can be built from this repository and verified on this host.

**Negative / accepted costs**

- There is no phone client: listening in transit and uploading from a phone are unavailable. The
  owner accepted this on 2026-12-14.
- Offline downloads, the offline playlist mutation queue, the mobile navigation and the
  390 × 844 design gate are removed, not ported. Their history stays in git and `CHANGELOG.md`.
- The Android-only guarantees are deleted as requirements instead of being proven; this ADR is the
  record that they were never verified, so no later document can claim they were.
- The contract keeps `android` in two enums for stored data compatibility. A future cleanup needs
  a data migration and a breaking contract change, not an edit to the enum.

**Follow-up work**

- Keep `android` accepted in `packages/contracts/src/index.ts` and both OpenAPI enums; examples and
  descriptions name the desktop client.
- A browser client, if ever wanted, starts with a new ADR covering web auth, the CORS allow-list,
  file import and hosting. It does not begin by resurrecting `apps/mobile`.
- Revisit the desktop-only decision if a phone client becomes a requirement again; that is a new
  ADR, and this one stays as the record of why the removal happened.

## Revisit if

The owner needs to listen to or add music while away from the desktop, or a maintainer proposes a
second client. Neither is a reason to edit this ADR: write the client ADR and supersede this one if
the product direction changes.
