# CI/CD

> Status: **partly implemented (2026-12-07).** `.github/workflows/ci.yml` exists and is the truth
> for §4, §5 and §6 below; everything not in that file is marked **Planned** with the reason.
> Test strategy and the gate rationale: [ADR-0010](../adr/0010-testing-and-ci-gates.md).
> Toolchain: [ADR-0001](../adr/0001-monorepo-and-toolchain.md).
>
> Everything runs on GitHub Actions. There is no other CI and no self-hosted runner. Images are
> built and, on a `v*` tag, pushed to GHCR by `publish-image` (§7) — that is the image
> `deploy/docker-compose.yml` pins with `BERRYDISCO_TAG`. Google Play is still reached by hand (§9).
> Since 2026-12-07 the three Electron installers and their update feeds are built by
> `desktop-package` and uploaded as workflow artefacts — nothing is published to a GitHub Release
> (§8).
> Where this file and [TESTING](../qa/TESTING.md) disagree, TESTING wins and this file is the bug.

---

## 1. Flow

```text
main ──●──────●─────────●──────────●────────●───────
        \    /          \          \        \
         PR (feat/x)     PR         PR       tag v1.1.0 ──► (manual) release
                                                 ├─► GHCR image, multi-arch + SBOM (§7)
                                                 ├─► desktop-package: AppImage, NSIS, dmg+zip
                                                 │   and their feeds, as workflow artefacts (§8)
                                                 ├─► GitHub Release (by hand, §8)
                                                 └─► Play internal track (by hand, §9)
```

- **`main` is always releasable.** Every push and PR runs the four unconditional jobs in §4
  (`changes`, `verify`, `image`, `desktop-e2e`) plus the client-gated `mobile` → `manifest` →
  `apk` → `apk-release` chain; `desktop-package` runs on `workflow_dispatch` and `v*` tags only,
  and a `v*` tag also triggers `publish-image`. Nothing is deployed automatically.
- **Branches**: `feat/<slug>`, `fix/<slug>`, `docs/<slug>`, `chore/<slug>`. Short-lived, squash
  merged, deleted. No `develop`, no release branches; a hotfix is a patch tag off `main`.
- **Commits**: Conventional Commits **by convention, not by tooling** — there is no `commitlint`, no
  husky hook and no PR-title check in this repository (§10, Planned). Types: `feat, fix, perf,
  refactor, docs, test, build, ci, chore, revert`. Scopes: `api, worker, desktop, mobile, contracts,
  db, tokens, deploy, docs`. A reviewer is the enforcement.
- **PRs**: one concern each. Docs and the code they describe move together (see `AGENTS.md`). A PR
  that changes `docs/api/openapi.yaml` must include the regenerated `openapi.d.ts` and
  `apps/mobile/src/api/schema.g.ts` in the same commit — `verify` checks it, it does not fix it.
- **Releases**: annotated tag `vX.Y.Z` on `main`. Tagging is a human action, never a scheduled one,
  and the steps after it are the checklist in §11 — there is no `release` workflow. The tag
  re-runs the gate and runs `desktop-package`, which publishes nothing (§8).

## 2. Versioning

SemVer applies to the **product**, not per package. All artifacts (image, Electron app, Android
app) share one version number so a bug report says exactly one thing.

| Change | Bump |
| --- | --- |
| `feat` in any app or package that reaches a user | minor |
| `fix`, `perf` | patch |
| `BREAKING CHANGE:` footer, or an API shape change | major — but see below |
| `docs`, `ci`, `chore`, `test`, `refactor` only | no release |

Until **M2 exit the major stays `0`**, which per SemVer means a minor bump may break things: API
and client can move together because the only user is the maintainer. **`1.0.0` is tagged at M2
exit**, when both clients are usable end to end and the API is frozen. From then on a breaking
`/api/v1` change is a major bump, and the negotiation path is `capabilities` in `/server/info`,
not a version check ([ARCHITECTURE §11](../ARCHITECTURE.md)).

Prereleases: `v1.1.0-rc.1`, `v1.1.0-rc.2`. `rc` is the Electron/Android canary channel (§8, §9).
Images published from an `rc` tag get the `v1.1.0-rc.1` tag and no `latest`.

## 3. `CHANGELOG.md`

[Keep a Changelog 1.1.0](https://keepachangelog.com/en/1.1.0/) format, hand-curated, grouped
`Added / Changed / Deprecated / Removed / Fixed / Security`, newest first, with a permanent
`## [Unreleased]` section.

The draft is produced by hand: `git log --no-merges --pretty='%s' <last-tag>..HEAD` on the
maintainer's machine, then rewritten in user language — "import no longer stalls on files with no
album tag", not "fix worker". There is no job that generates it (a `CHANGELOG.draft.md` artefact
was planned, not built). Commit titles are a changelog *input*, not the changelog. Entries never
say "various fixes".

## 4. Pipeline

Ten jobs. This table is `.github/workflows/ci.yml`, and nothing is listed here that the workflow
is not:

| Job | Trigger | What it runs | Gate |
| --- | --- | --- | --- |
| `changes` | every PR, every push to `main` and every `v*` tag | `dorny/paths-filter` with one filter (`mobile`) over `apps/mobile/**`, `packages/contracts/**`, `packages/design-tokens/**`, `docs/api/openapi.yaml`, `design/tokens.json`, the two generator scripts, the workflow file | No gate; a guard, because a required check skipped by `if:` still reports while one skipped by `paths-ignore` never resolves (§6) |
| `verify` | every PR, every push to `main` and every `v*` tag, with a `postgres:16-alpine` service on `127.0.0.1:55432` | `pnpm verify`, then `pnpm coverage` (the same suite instrumented; enforces the `coverage.thresholds` in `vitest.config.ts`, ~11 s), then `pnpm contract:types && git diff --exit-code packages/contracts/src/generated/openapi.d.ts apps/mobile/src/api/schema.g.ts apps/desktop/src/main/api-paths.g.ts`, then `pnpm tokens && git diff --exit-code apps/mobile/src/design/tokens.g.ts packages/design-tokens/dist`, then `pnpm --filter @berrydisco/desktop build`, then `pnpm build` | Blocking; this is the whole JS/TS gate |
| `image` | after `verify` | `docker build -f deploy/Dockerfile -t berrydisco:ci .`, then `docker run --rm berrydisco:ci node --version` | Blocking. A single-arch build smoke: no registry, no SBOM, no scan |
| `publish-image` | `v*` tags only, after `verify` and `image` | buildx multi-arch (`linux/amd64,linux/arm64`) `docker/build-push-action`, login with `GITHUB_TOKEN` (`packages: write`), `docker/metadata-action` tags: `sha-<short>`, `vX.Y.Z`, `X.Y`, and `latest` on every tag that is not an `-rc.`; `sbom: true`, `provenance: mode=max`, gha layer cache; `cosign sign --yes` on the pushed digest with `id-token: write` (keyless); the image reference is `ghcr.io/<owner>/<repo>` lower-cased from `github.repository` | Blocking on a tag. No Trivy. The package is created **private** on first push: make it public once on the package settings page, or an anonymous `docker compose pull` fails |
| `desktop-e2e` | after `verify`, every PR, every push to `main` and every `v*` tag, **not** path-filtered | `xvfb-run -a pnpm test:e2e:desktop`: `electron-builder --dir`, then the six §7.3 journeys against the packaged binary with a real API, worker and the same Postgres service (`berrydisco_e2e`, created by the suite); Playwright report, traces and `.e2e/logs` uploaded on failure | Blocking |
| `desktop-package` | `workflow_dispatch` and `v*` tags only, after `verify`; **never** on a PR | A three-way matrix of the real packager, one runner per platform: `ubuntu-latest` → `electron-builder --linux AppImage`, `windows-latest` → `--win nsis`, `macos-latest` → `--mac dmg zip`, each with `--publish never`, then a `yaml` parse of the feed it wrote (`latest-linux.yml`, `latest.yml`, `latest-mac.yml`) asserting the version and that the named asset exists, then `actions/upload-artifact@v4` (`berrydisco-linux-appimage`, `berrydisco-windows-nsis`, `berrydisco-macos`, 14 days). `fail-fast: false`: one platform failing must not cancel the other two | Not a required check and not on PRs: minutes long per platform, and the correctness gate is `verify` + `desktop-e2e`. Advisory in practice, not by `continue-on-error`: a tag whose installer does not build is visible as red |
| `mobile` | gated by `changes` | Node 22 + pnpm, then `pnpm install --frozen-lockfile` **inside `apps/mobile`** (its own hoisted workspace), `pnpm typecheck`, `pnpm exec jest --ci --runInBand` (53 suites), `expo export --platform web`, `playwright install --with-deps chromium`, then `playwright test` — 17 screen screenshots plus the four mockup reference frames — uploaded as `berrydisco-design-screens`. No Gradle step: this job never sees a merged manifest | Blocking when it runs |
| `manifest` | after `mobile` | JDK 21, then `expo prebuild --platform android --no-install`, `./gradlew :app:processReleaseManifest --no-daemon` (AGP's manifest merger, **release**: the debug source set Expo generates allows cleartext for Metro and is not shipped), then `pnpm run check:manifest` — `scripts/check-generated-manifest.mjs` reads the **merged** manifest under `android/app/build/intermediates/merged_manifests/` and asserts the SECURITY §4.2 controls: cleartext denied, backups off, the exact permission set, none of the blocked permissions granted, no `VIEW` filter, expo-audio's playback service present and unexported, and only the launcher plus the `DUMP`-guarded profile installer exported (M1–M4, M7, M10, M12). On failure the job prints the merged file to the log | **Blocking.** It named controls no other job can report, and an advisory gate on a security control is not a gate. Its first runner run (2026-12-08) failed while asserting the debug merge and was fixed to assert release |
| `apk` | after `mobile` | `expo prebuild --platform android --no-install` (generates the project from `app.config.js`), then Gradle `assembleDebug`; artifact `berrydisco-debug-apk` | Advisory (`continue-on-error`). A compile gate only: the manifest assertions belong to `manifest`. Added with ADR-0018, first green on a runner on 2026-12-08; it is not the shipping artefact |
| `apk-release` | after `apk` | Gradle `assembleRelease` — the only step that runs R8 and resource shrinking — artifact `berrydisco-release-apk-unsigned` | Advisory: signed with the debug keystore, not the shipping build; skipped, not failed, when the client is unchanged |

`verify` runs one Postgres service for the integration half; there is no testcontainers layer and
no Docker-in-Docker. The workflow sets
`TEST_DATABASE_URL=postgres://berrydisco:test@127.0.0.1:55432/berrydisco_test`, and the tests open
that database, run migrations once (`openTestDatabase`) and truncate between files
([TESTING](../qa/TESTING.md) §3.1). The desktop E2E job points the suite at `berrydisco_e2e`
(`E2E_DATABASE_URL`) and exports `E2E_ELECTRON_NO_SANDBOX=1`, because the hosted runner cannot
install Chromium's setuid sandbox helper.

The two artefact drift checks live in `verify`, next to each other: `pnpm contract:types && git
diff --exit-code packages/contracts/src/generated/openapi.d.ts apps/mobile/src/api/schema.g.ts` and
`pnpm tokens && git diff --exit-code apps/mobile/src/design/tokens.g.ts packages/design-tokens/dist`.
Both are also steps of `pnpm verify` itself, so a developer cannot pass locally while CI fails on
drift. Both generated trees are committed on purpose; regeneration is the check, and `mobile`
never rewrites them.

### 4.1 Planned jobs

Target state, not current state. Each row says what is missing:

| Planned job | Missing piece |
| --- | --- |
| `docs` (`lychee`, `mmdc`, `redocly lint`) | `pnpm docs:check` covers links, anchors, ADR index and status lines with no dependency; mermaid rendering and OpenAPI lint need `mmdc`/`redocly` and a `redocly.yaml`, neither of which exists |
| `lint`, `typecheck`, `unit`, `integration` as separate jobs | They run inside `verify`; splitting them buys parallelism and a second Postgres service, and that trade has not been made |
| `contract` (`oasdiff` + a client regeneration diff) | `oasdiff` is not installed; the two regeneration diffs that do exist (`openapi.d.ts` + `schema.g.ts`) run in `verify`, and `mobile` never rewrites them |
| `build-api-image` (buildx multi-arch, SBOM, provenance, Trivy) | The build half now exists (`publish-image`, §7: multi-arch, SBOM, provenance, cosign). Trivy is still a human step |
| `e2e` (nightly compose smoke) | No cron entry and no seeded compose stack. `publish-image` does produce `sha-` images to pull |
| `perf` (nightly k6) | No k6 scripts; §6 of TESTING is one recorded local run |
| `schemathesis` (nightly) | Not installed; no fixture database |
| `audit` (weekly) | `pnpm audit` is not wired anywhere and there is no `audit-exceptions.json` |
| `release` (Electron publish, AAB → Play) | No `release` workflow. `publish-image` (§7) pushes and signs the image on a `v*` tag; `desktop-package` (§8) builds the three installers and uploads them as artefacts, but there is no `--publish always`, no `GH_TOKEN`, no GitHub Release and no Play upload. §11 is the manual path |

## 5. No task runner: how the workspace is driven

**Turborepo is not a dependency of this repository** — there is no `turbo.json`, no `.turbo`
directory and no `--filter=...[origin/main]` anywhere in `package.json` or the workflow. ADR-0001
records the decision and its amendment. What replaced it:

| Need | What does it today |
| --- | --- |
| "Run everything" | `pnpm verify`, which is a literal `&&` chain in root `package.json` (§4, TESTING §9) |
| Per-package tasks | Root scripts that shell out (`pnpm --filter @berrydisco/desktop build`) or run `tsc`/`eslint`/`vitest` over the whole workspace at once |
| Change detection | `dorny/paths-filter` for the one expensive job (`mobile`). `lint`, `typecheck` and `test` are not incremental and not filtered: a one-line change pays the full ~20 s Vitest run |
| Caching | `actions/setup-node` with `cache: pnpm` (and `cache-dependency-path: apps/mobile/pnpm-lock.yaml` for the client); an `actions/cache` entry for the Electron binary cache, keyed per OS in `desktop-package` because the directory differs (`~/.cache/electron`, `~/AppData/Local/electron/Cache`, `~/Library/Caches/electron`); `gradle/actions/setup-gradle` for the native build |

`apps/api` and `apps/worker` have no `scripts` block of their own: their entrypoints are root
scripts (`pnpm dev:api`, `pnpm start:worker`, …) that run `tsx` against `apps/*/src`. A per-package
task runner would add a config file to express a graph that has four edges.

## 6. Required checks and the mobile guard

Branch protection lives in repository settings, not in this repository, so treat this section as
the instruction for whoever configures it: **only require check names the workflow actually
produces.** With `ci.yml` as committed those are `changes`, `verify`, `image`, `desktop-e2e`,
`mobile`, `manifest` and `apk-release`. Requiring `docs`, `lint`, `typecheck`, `unit`, `integration`
or `contract` would block every merge, because no job by those names exists.

- `verify`, `desktop-e2e` and `image` run on every PR, every push to `main` and every `v*` tag, so
  they always report. `desktop-e2e` is deliberately **not** path-filtered: a skipped required check never
  resolves.
- `mobile` is guarded by `changes` with `if: needs.changes.outputs.mobile == 'true'`. A job skipped
  by `if:` still reports a conclusion ("skipped"), which satisfies a required check; a workflow
  skipped by `paths-ignore` reports nothing and leaves the PR waiting. That asymmetry is the whole
  reason the guard job exists.
- `manifest` needs `mobile`, so it inherits the guard: it runs when the client (or the contract, the
  tokens, the workflow) changed, and reports "skipped" otherwise. It is **blocking** — it is the
  only job that reads the merged manifest, which is where a native module's declared permission or
  exported component first becomes visible (SECURITY §4.2).
- `apk` and `apk-release` are deliberately not required: both are `continue-on-error`, they compile
  the generated project rather than assert anything, and the release APK is signed with the debug
  keystore. Their result is evidence for a human, not a merge gate.
- `desktop-package` is not in the required list because it never runs on a PR (`if:` limits it to
  `workflow_dispatch` and `v*` tags). Requiring it would leave every PR waiting for a check that
  reports nothing until the tag exists.
- **There is no docs-only fast path.** A PR touching only `docs/**` still runs `verify` (whose first
  step is the docs check) and `desktop-e2e` (packaging plus six journeys). Making a docs PR cheap
  needs a `paths` filter on `desktop-e2e`, which the guard pattern above then has to absorb.

## 7. Image publishing

> **Implemented on `v*` tags.** `publish-image` runs after `verify` and `image`, pushes
> `linux/amd64` and `linux/arm64` to `ghcr.io/<owner>/<repo>` (lower-cased, because a Docker
> reference cannot carry an owner's capitals) with an SBOM and `provenance: mode=max`, and signs
> the pushed digest with cosign, keyless over GitHub OIDC. It does **not** run Trivy. Two manual
> steps remain: confirm the package is anonymously pullable (a public repository's package inherits
> the repository's visibility — `v0.1.0` was; a private package fails an anonymous
> `docker compose pull`, and the fix is one setting on the package page), and run Trivy on the
> pushed digest — a HIGH/CRITICAL finding is a reason to fix and re-tag, and the job does not look
> for one.

One image, two entrypoints ([ADR-0003](../adr/0003-postgres-only-state.md)). Published to
`ghcr.io/togudv/berrydisco`.

Tags: `vX.Y.Z` and `X.Y` on a tag, the same `sha-<short>` for traceability, and `latest` on every
tag that is not an `-rc.`. **Nothing is pushed from `main`**, so `latest` never points at an
untagged commit — a floating tag that tracks `main` is a database migration waiting to happen on
someone's NAS. The source of truth is the `publish-image` job in
[`.github/workflows/ci.yml`](../../.github/workflows/ci.yml); this section states the policy, not
the YAML.

Scanning comes before signing, because you sign what you scanned. Trivy is a human step on the
digest the job reported:

```bash
trivy image --severity HIGH,CRITICAL --ignore-unfixed --exit-code 1 ghcr.io/togudv/berrydisco:v0.1.0
cosign verify --certificate-identity-regexp 'https://github.com/ToguDV/BerryDisco/.*' \
  --certificate-oidc-issuer https://token.actions.githubusercontent.com \
  "ghcr.io/togudv/berrydisco@${DIGEST}"
```

A CVE with no fixed version (`--ignore-unfixed`) does not block a release, because blocking on it
means shipping nothing for weeks; it goes in the release notes instead.

## 8. Electron

**Built by CI, published by hand.** The `desktop-package` job (§4) is the only place the three
installers exist: `ubuntu-latest` builds the AppImage, `windows-latest` the NSIS installer and
`macos-latest` the DMG plus the mac ZIP. It runs on `workflow_dispatch` and on a `v*` tag, never on
a PR, and every invocation ends in `--publish never`: a dispatch run uploads workflow artefacts and
creates no release. Publishing a GitHub Release stays a human step in §11.

The configuration is the `build` block of
[`../../apps/desktop/package.json`](../../apps/desktop/package.json) (there is no
`electron-builder.yml`):

| Key | Value | Why |
| --- | --- | --- |
| `linux.target` | `AppImage` | one file, no install step, no root |
| `win.target` | `nsis` | `oneClick: false`, `allowToChangeInstallationDirectory: true` |
| `mac.target` | `dmg`, `zip` | the DMG is what a human installs; the ZIP is the format Squirrel.Mac updates from, which is why both are targets |
| `mac.identity`, `mac.notarize` | `null`, `false` | explicitly unsigned. `identity: null` is the documented opt-out from code signing (`scheme.json` types it `["null", "string"]`), so the build does not depend on which identities happen to be in a runner's keychain; `notarize: false` disables the `@electron/notarize` step, which could not run without Apple credentials anyway |
| `publish` | `provider: github`, `owner: ToguDV`, `repo: BerryDisco`, `releaseType: draft` | the repository that also publishes `ghcr.io/togudv/berrydisco` (§7). `draft` is the electron-builder default; it is written out so the intent does not rest on a default, and a publish never goes live without a human |
| `executableName` | `berrydisco` | the binary under `release/linux-unpacked/` is what the E2E suite launches |

### 8.1 The update feed

The publish provider is what makes `electron-builder` write update metadata at all, so the feed
exists from M2 while nothing reads it until M3. One file per platform, named by
`getUpdateInfoFileName` in `app-builder-lib@26.18.0` (`out/publish/updateInfoBuilder.js:51`):

| Platform | Feed file | Evidence |
| --- | --- | --- |
| Linux | `release/latest-linux.yml` | measured on this host, table below |
| Windows | `release/latest.yml` | same code path, the Windows suffix is empty; not buildable on this host |
| macOS | `release/latest-mac.yml` | measured on this host from the `zip` target, table below; the `dmg` target is not buildable here |

The Linux feed is **not** `latest.yml`. `desktop-package` parses the file after packaging and fails
when `version` does not match `apps/desktop/package.json`, or when the asset it names was not built.
**Asset names are API**: `electron-updater` resolves `files[0].url` verbatim, so renaming an
artefact breaks updates silently rather than loudly.

Measured on the Linux dev host, 2026-12-07 — `pnpm --filter @berrydisco/desktop build`, then
`electron-builder --linux AppImage --publish never` and `electron-builder --mac zip --publish
never`; electron-builder 26.18.0, Electron 45.6.1, x64:

| Artefact | Value |
| --- | --- |
| `release/BerryDisco-0.1.0.AppImage` | 132,821,858 bytes (126.7 MiB) |
| `release/latest-linux.yml` | 372 bytes: `version: 0.1.0`, `files[0].url: BerryDisco-0.1.0.AppImage`, `size` equal to the file above, embedded `blockMapSize: 140150`, and a `sha512` equal to `openssl dgst -sha512 -binary` of that file |
| `release/BerryDisco-0.1.0-mac.zip` | 127,864,832 bytes (121.9 MiB), from `electron-builder --mac zip --publish never`; electron-builder logged `skipped macOS application code signing reason=supported only on macOS` |
| `release/latest-mac.yml` | 345 bytes: `version: 0.1.0`, `files[0].url: BerryDisco-0.1.0-mac.zip`, `size` and `sha512` matching that file |
| Wall clock | 2.7 s renderer build; 26.6 s for the AppImage; 83.3 s for the mac ZIP |

**Not verified on this host.** NSIS needs wine (`which wine` and `which wine64` are both empty), and
the DMG needs `sips`, `codesign` and `hdiutil`: `electron-builder --mac dmg zip` stops here at
`spawn sips ENOENT`, which is why the mac measurement above comes from the `zip` target alone. The
ZIP is not a shipping artefact — it is the piece of the mac target that this host can produce, and
it exists to prove `latest-mac.yml`. Both the DMG and NSIS belong to the matrix, and neither has
been observed on a GitHub runner from here yet, so TESTING §2 keeps them off the blocking list and
The "never built" half of that sentence stays true until a `workflow_dispatch` run is linked here.

### 8.2 Auto-update (M3)

Auto-update is not implemented and `electron-updater` is **not** a dependency of `apps/desktop`:
the feed is produced, nothing consumes it. What M3 has to add, in full: `electron-updater` as a
dependency of `apps/desktop` and the wiring in the main process (`autoDownload: true`,
`autoInstallOnAppQuit: true`, a check on launch and every 6 h, `allowPrerelease` true only for
`-rc.` builds, the resolved feed URL logged, and the existing unsigned-build dialog shown before an
install); the publish half, either `--publish always` with `GH_TOKEN` in `desktop-package` or the
three feeds and their assets attached by hand to the release whose tag equals `version` in each
feed, because a feed that points at a release with a different tag is silently never offered to
clients; a Developer ID on macOS, because Squirrel.Mac refuses to install an unsigned update and an
unnotarized arm64 build does not launch at all; and one executed run of the rollback procedure
below on a real install, which is the gate the milestone already names.

**Timing (authoritative: [`../product/ROADMAP.md`](../product/ROADMAP.md)).** Auto-update ships in
**M3**, not at `1.0.0`: M2 produces the feed and the packaging matrix exercises it, M3 consumes it.
A silent self-replacing client is not acceptable before the rollback story below has been executed
once on a real install.

Code signing status:

| Platform | M2 | Later |
| --- | --- | --- |
| Windows | Unsigned; users see SmartScreen "unrecognised app" | EV/OV certificate via `CSC_LINK` + `CSC_KEY_PASSWORD` |
| macOS | Unsigned **and unnotarized**, built by `desktop-package` on `macos-latest` — arm64 builds refuse to launch without a manual quarantine removal | Developer ID + `notarize` with `APPLE_ID`, `APPLE_APP_SPECIFIC_PASSWORD`, `APPLE_TEAM_ID` |
| Linux | Unsigned AppImage (normal) | unchanged |

macOS signing is deferred until a Developer ID exists (no date); the deferral is recorded in
[`../product/PRODUCT_SPEC.md`](../product/PRODUCT_SPEC.md) §6.1.

The macOS DMG exists as a build product; that is not the same as supporting the platform. Because
unsigned arm64 binaries do not start, a DMG that is ever published must be labelled "requires
manual approval" in the release notes, and the artefact is evidence that the target builds, not a
supported download. Signing and notarisation wait for a Developer ID to exist, which is a
procurement problem, not an engineering one. The mitigation humans see is an explicit dialog, not a
silent install experience: on first launch of an unsigned build the main process shows a modal
naming the build as unsigned, states the SHA-256 of the running executable and links to the release
page, and the About panel permanently shows `unsigned build`. No security theatre, no hiding it.

Staged rollout: `electron-updater` has no first-party percentage rollout (verify against the
version pinned in `apps/desktop`; do not assume `stagedRollout` exists — it is not a
documented feature of electron-updater 6.x). The practical equivalent is the channel: publish
`v1.1.0-rc.1` as a prerelease, install it on the maintainer machine for a day, then tag `v1.1.0`.
Percentage rollout would need a self-hosted update server — **not decided; no ADR covers release
channels yet**, so `-rc.` tags are the gate.

Rolling back a bad release: (1) fix forward with a patch release — this always works and is the
default; (2) if that will take hours, unpublish the release (back to draft) so new installs do not
get it — existing installs have already updated and `electron-updater` will **not** downgrade, so
pushing an older `latest.yml` does nothing for them; (3) for a build that corrupts local state
(safeStorage, upload resume files), the release notes tell users to delete the app data directory
and reinstall the previous version — write the exact path in the notes (`%APPDATA%\BerryDisco`,
`~/Library/Application Support/BerryDisco`, `~/.config/BerryDisco`).

## 9. Android

> **Manually run.** The `manifest` job asserts the merged Android manifest and `apk` / `apk-release`
> compile it, but nothing is signed with the upload key and nothing is uploaded to Play. The steps
> below are the release procedure, performed by hand.

Keystore: generated once, stored in the password manager and as GitHub secrets. Never in the repo,
never in an artifact.

```bash
keytool -genkeypair -v -keystore ~/berrydisco-upload.jks -keyalg RSA -keysize 4096 \
  -validity 10000 -alias upload
base64 -w0 ~/berrydisco-upload.jks | pbcopy     # → ANDROID_KEYSTORE_BASE64
```

CI reconstructs it at build time (the file is gitignored, along with `android/key.properties`):

```bash
echo "$ANDROID_KEYSTORE_BASE64" | base64 -d > android/upload.jks
printf 'storeFile=../upload.jks\nstorePassword=%s\nkeyAlias=upload\nkeyPassword=%s\n' \
  "$ANDROID_KEYSTORE_PASSWORD" "$ANDROID_KEY_PASSWORD" > android/key.properties
```

Version: `--build-name=$VERSION --build-number=$((major*10000 + minor*100 + patch))`. `1.0.0` →
`10000`, `1.2.3` → `10203`. The formula is monotonic, readable, and leaves room for 99 patch
releases per minor version.

```bash
cd apps/mobile && pnpm exec expo prebuild --platform android --no-install
cd android && ./gradlew bundleRelease -PversionCode=10000 -PversionName=1.0.0
```

Tracks: **internal → closed → production**, each promotion a deliberate step after a day of real
use. The very first upload for a new app must be done by hand in the Play Console — the API cannot
create the initial release. After that:

```yaml
- uses: r0adkll/upload-google-play@v1
  with:
    serviceAccountJsonPlainText: ${{ secrets.PLAY_SERVICE_ACCOUNT_JSON }}
    packageName: dev.berrydisco.app
    releaseFiles: build/app/outputs/bundle/release/app-release.aab
    track: internal
    status: completed
```

Production goes out at `userFraction: 0.1`, then 0.5, then 1.0 after 24 h with no spike in
`Android Vitals` crash-free-session rate (target ≥ 99.5 %). `status: halted` stops new installs at
the current fraction without unpublishing.

A rejected release (policy, metadata, target API level below Play's annual requirement) does not
affect installed users — it only blocks the new version. Fix, bump patch, rebuild with a **higher
`versionCode`** (Play never accepts a reused code), resubmit. Never delete a release or edit a
submitted AAB; the audit trail is the only defence in an appeal.

## 10. Secrets

| Secret | Used by | Rotation |
| --- | --- | --- |
| `GITHUB_TOKEN` | `verify`, `image`, `publish-image` (package write on a tag; `id-token: write` is used by keyless cosign, not a stored secret) | Automatic, per run |
| `ANDROID_KEYSTORE_BASE64` | Planned `release` (Android); no workflow uses it yet | Not rotatable. Losing it means a new app listing; Play *may* grant a key upgrade, do not rely on it |
| `ANDROID_KEYSTORE_PASSWORD` | Planned `release` | Change only with a keystore re-export; old AABs must stay installable |
| `ANDROID_KEY_PASSWORD` | Planned `release` | Same |
| `PLAY_SERVICE_ACCOUNT_JSON` | Planned `release` | GCP IAM key: rotate every 90 days, revoke then create, never overlap two live keys |
| `COSIGN_*` | none: `publish-image` signs keyless over GitHub OIDC | Nothing to rotate. A pinned key would need an offline ceremony — not planned |
| `RESTIC_PASSWORD` | operator only, never CI | `restic key add` then `restic key remove`; a lost password means an unreadable backup |

The `ci.yml` file itself needs no repository secret: it installs from the lockfile, runs the suite
against a service container and builds an image it never pushes. Any secret added to a workflow
(the Android keystore, the Play service account, `GH_TOKEN` for `electron-builder`) belongs here in
the same commit.

`POSTGRES_PASSWORD`, `JWT_SECRET` and `ADMIN_PASSWORD` are runtime secrets, not CI secrets: they
live in `deploy/.env` on the host (mode `0600`) and are rotated per [`RUNBOOK.md`](RUNBOOK.md).
They must never appear in a workflow file, a log, or an issue.

## 11. Release checklist

Run by hand: there is no `release` workflow. A `v*` tag re-runs the whole workflow and adds
`desktop-package`, which builds the installers and uploads them as workflow artefacts with
`--publish never`; every box below is still a human step, and nothing in this repository creates a
GitHub Release.

- [ ] `main` is green: `verify`, `image`, `desktop-e2e` and, when the client changed, `manifest`
      passed on the exact commit being tagged
- [ ] `CHANGELOG.md` Unreleased section rewritten in user language and dated
- [ ] Version bumped in `package.json` (root), `apps/desktop/package.json`, `apps/mobile/package.json` and `apps/mobile/app.config.js`
- [ ] The Android `versionCode` matches `major*10000+minor*100+patch`
- [ ] Contract diff reviewed by eye: `/api/v1` is frozen, so any breaking change is a new ADR
      (`oasdiff` is the planned check and is not installed)
- [ ] Generated artefacts current: `pnpm contract:types` and `pnpm tokens` produce no diff
      (`pnpm verify` already proves this)
- [ ] Migration present and tested against a dump of a real library (`pg_restore` then boot)
- [ ] Release notes include: upgrade order (`api` before `worker`), backup step, known issues
- [ ] Unsigned-build warning text is accurate for this version (Electron)
- [ ] Android release tested on a physical device on the internal track for 24 h
- [ ] `desktop-package` uploaded the three installers and their feeds for the tag being released
      (`latest.yml`, `latest-mac.yml`, `latest-linux.yml`; the job asserts each one names a file it
      built, §8)
- [ ] Electron `-rc.1` installed on the maintainer machine for 24 h before the stable tag
- [ ] Tag pushed: `git tag -a v1.1.0 -m "v1.1.0" && git push origin v1.1.0`
- [ ] `publish-image` pushed the multi-arch image and signed its digest; `docker pull
      ghcr.io/togudv/berrydisco:v1.1.0` works without credentials (on a machine that is not logged
      in to GHCR). A private package is the one thing this can hide; set it public on the package
      page.
- [ ] Draft GitHub Release read end to end, then published (this is what feeds auto-update)
- [ ] `cosign verify` on the published image digest succeeds
- [ ] Post-release: `docker compose pull && up -d` on the reference host, `health/ready` green, one
      upload and one seek verified from each client

## 12. Repository settings

The parts of a public repository that live in GitHub's settings, not in this tree. They are one-time
actions after the repository is created; each row says why it matters, not just what to click.

| Setting | Value | Why |
| --- | --- | --- |
| Visibility | Public | The license ([ADR-0013](../adr/0013-license.md)) is chosen for publication |
| Default branch, merges | `main`, squash only, delete head branches | One concern per commit; the squash message is the changelog entry (§3) |
| Branch protection on `main` | Require `changes`, `verify`, `image`, `desktop-e2e` and `manifest` (skipped, not absent, when the client is unchanged §6); require branches to be up to date; no force-push | The names must be the ones the workflow actually produces (§6); requiring a name that never resolves blocks every merge. `desktop-package` is deliberately not required: it only runs on a tag |
| Private vulnerability reporting | Enabled (Settings → Code security) | `SECURITY.md` and the issue-form config both send reports to `/security/advisories/new`; disabled, that link is a dead end |
| Dependabot alerts and security updates | Enabled | `.github/dependabot.yml` only covers version updates |
| Actions → Workflow permissions | Read-only by default, with `publish-image` requesting `packages: write` and `id-token: write` per job | A workflow that ever needs more says so in its job, not in a repository-wide toggle |
| Actions → Allow GitHub Actions to create pull requests | Off | Nothing here opens PRs; the `desktop-package` job never publishes |
| GHCR package visibility | Public — inherited from the public repository on the first `v*` tag | An anonymous `docker compose pull` is what an operator does first. On a private package (possible when the repository is private or an org policy says so) that pull is `unauthorized` (§7) |
| Topics / description | whatever the repository is; not enforced | Discoverability only |

There is no `CODEOWNERS` and no review requirement: the project has one maintainer, and a required
approval from someone who does not exist would block every merge.
