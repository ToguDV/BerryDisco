# 0022 — Desktop auto-update through electron-updater, gated on an unsigned-build dialog

- **Status:** Accepted (2026-12-10)
- **Date:** 2026-12-10
- **Affects:** `apps/desktop` (`package.json` dependency, `src/main/auto-update.ts`,
  `src/main/index.ts`), `docs/SECURITY.md` E13, `docs/ops/CI_CD.md` §8.2, `docs/ops/RUNBOOK.md` §15
- **Implements:** the M3 auto-update wiring specified in [`../ops/CI_CD.md`](../ops/CI_CD.md) §8.2
  since the feed started being published (v0.1.1). It amends no Accepted ADR: ADR-0007 already
  assigns auto-update to the desktop main process.

## Context

Since v0.1.1 the `release` job publishes the three electron-builder update feeds
(`latest-linux.yml`, `latest.yml`, `latest-mac.yml`) and their assets on the GitHub Release whose
tag equals the feed `version` ([CI_CD §8.1](../ops/CI_CD.md)). Nothing consumed them:
`electron-updater` was not a dependency of `apps/desktop`, there was no check, download or install
path in main, and users updated by installing the next release by hand.

Two constraints bound any consuming design. First, the configuration is already specified and
published: `publish` (GitHub, `ToguDV/BerryDisco`) in `apps/desktop/package.json`, asset names are
API because `electron-updater` resolves `files[0].url` verbatim, and the feed's AppImage-first
ordering is what keeps Linux on the AppImage. Second, signing does not exist yet and is deferred
by the owner (2026-12-10): macOS ships `identity: null` and `notarize: false`, Windows ships
unsigned. Squirrel.Mac refuses to install an unsigned update and an unnotarized arm64 build does
not launch at all (CI_CD §8.2), so an executed real-install update — and the one executed run of
the rollback procedure CI_CD §8.2 names as the milestone gate — cannot happen until a Developer
ID and a Windows certificate exist. That deferral is a procurement problem, not an engineering
one, and this ADR does not advance it.

CI_CD §8.2 also described an "existing unsigned-build dialog" shown before an install. No such
dialog was in the tree: the only `dialog` uses in main were the file-open dialogs in `ipc.ts`.
The specification had run ahead of the code.

## Options considered

| Option | Pros | Cons |
| --- | --- | --- |
| A — `electron-updater` in main, policy in `src/main/auto-update.ts` behind an injected updater port | The library electron-builder 26 already writes feeds for; differential (blockmap) downloads; one adapter, unit-testable scheduling/prerelease/dialog policy with a fake updater and no Electron in the test process | A new runtime dependency in the packaged app; its macOS install path is unusable until signing exists |
| B — Hand-rolled feed check (fetch the GitHub Release, compare versions, download, relaunch) | No dependency; full control of the dialog and channels | Re-implements differential download, per-platform install/relaunch semantics and feed parsing — the exact surface asset naming already commits us to; every platform quirk becomes ours |
| C — Stay manual until signing exists | No unsigned-install risk at all | The published feed stays a dead artefact; the M3 wiring and its rollback story are unbuilt when signing lands, compressing both into the signing change |

## Decision

Option A. `electron-updater` (^6.8.11, the 6.x line electron-builder 26.18 writes feeds for) is a
runtime dependency of `apps/desktop`. The wiring in `src/main/auto-update.ts`, started from
`index.ts` after the window exists:

- `autoDownload: true`, and `autoInstallOnAppQuit: true` only for a signed build (the quit path
  §8.2 specifies). An unsigned build never arms the quit path — the confirmation dialog would
  otherwise be bypassable by quitting while it is open — and, as defence in depth, turns
  `autoInstallOnAppQuit` off synchronously before the dialog opens, because electron-updater
  registers its quit installer in the same tick as the download event and reads the flag then;
- one check on launch, then every 6 h (`UPDATE_CHECK_INTERVAL_MS` = 21,600,000 ms), never two
  checks in flight, and a failed check is logged (`autoupdate.*`), never fatal to startup; the
  in-flight `downloadPromise` the check resolves with is observed so a failed download is an
  `autoupdate.error`, not an unhandled rejection that stops main;
- `allowPrerelease` true only for `-rc.` builds (`allowsPrerelease(version)`), matching the
  staged-rollout channel in CI_CD §8.2 — a stable install never follows a prerelease;
- the resolved feed URL logged on every check, as a scheme-less `feedPath` field so the host and
  release tag survive the desktop logger's absolute-path redaction (`logger.ts` rule 4);
- an unsigned-build dialog (`autoupdate.ts` injected `confirmUnsignedInstall`, a native
  `dialog.showMessageBox` in `index.ts` with `Later` as the default button) before any install.
  The flag was never on in an unsigned build and is already off while the question is open, so
  closing the app (menu, dock, OS session end) with the dialog unanswered installs nothing;
  declining — or a dialog that throws, or no dialog wired — installs nothing, leaves it off and
  leaves the update for a later session, so electron-updater cannot install the downloaded
  update silently at the next quit. Confirming calls `quitAndInstall()` explicitly and never
  re-arms the quit path in that session.

The updater reaches the policy through the `AutoUpdaterPort` interface; `electronAutoUpdaterPort`
is the single adapter and imports `electron-updater` types only, so `auto-update.test.ts` drives
scheduling, prerelease gating, feed logging and the dialog policy against a fake updater with no
Electron loaded. Nothing runs unless the app is packaged; `BERRYDISCO_AUTO_UPDATE=off` (a test
seam beside `BERRYDISCO_E2E_WINDOW`) disables it in the E2E journeys.

**Trade-off accepted:** a silent-capable self-replacing client is wired while its builds are
unsigned, in exchange for the feed having a consumer whose behaviour is unit-tested before
signing makes it executable; the unsigned default (`unsignedBuild: true`) is what keeps that
trade safe — an unsigned update never installs without an explicit click, and the install
execution itself remains unproven and unclaimed until signing exists (owner deferral,
2026-12-10).

## Consequences

**Positive**

- The v0.1.1 feed has a consumer implementing CI_CD §8.2 verbatim; when signing lands, the
  remaining work is flipping `unsignedBuild` in `index.ts` and executing the rollback runbook,
  not building the channel under time pressure.
- Scheduling (launch + 6 h, single-flight, stop), the `-rc.` rule and the
  never-arm-in-an-unsigned-build / disarm-before-the-dialog / decline rules are covered by 22
  unit tests that fail without the module, including a quit while the dialog is open, a download
  that finishes after `stop()` and a rejected in-flight download that must not become an
  unhandled rejection.
- A support log now names the feed (`autoupdate.checking`, `feedPath` …) and every failure mode
  (`autoupdate.check.failed`, `autoupdate.error`, `autoupdate.install.deferred`) without a
  credential or a library path (the existing logger redaction applies).

**Negative / accepted costs**

- `electron-updater` joins the packaged app's dependency tree (lockfile entries in
  `pnpm-lock.yaml`); its own update and the updater's feed parsing are now supply-chain surface
  (SECURITY E13).
- Until macOS signing exists, macOS installs will not complete an auto-update at all
  (Squirrel.Mac refuses unsigned updates) and arm64 builds need the manual quarantine removal
  CI_CD §8.2 already records. The wiring does not change that and must not be read as claiming
  otherwise.
- `BERRYDISCO_AUTO_UPDATE=off` is read by the packaged binary, like the existing E2E seams; it
  is a test hook, not a documented user option.

**Follow-up work**

- When a Developer ID and a Windows certificate exist (deferred, owner 2026-12-10): set
  `unsignedBuild: false`, execute one real-install update per platform and one run of the
  rollback procedure in RUNBOOK §15, and record the evidence in CI_CD §8.2. Until then the
  rollback procedure is documented but unexecuted, like the unverified RUNBOOK sections.
- A percentage rollout would need a self-hosted update server; electron-updater 6.x has no
  first-party staged rollout (per the version pinned here), so `-rc.` remains the gate.

## Revisit if

Signing lands (the unsigned default and the dialog are revisited first), electron-updater drops
a platform this app ships, the feed stops being GitHub Releases (a self-hosted feed reopens the
percentage-rollout question), or a real-install run shows the dialog/install-on-quit interplay
differing from the unit-tested policy.
