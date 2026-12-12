# CI/CD

> Status: **partly implemented (2026-12-09).** `.github/workflows/ci.yml` exists and is the truth
> for §4, §5 and §6 below; everything not in that file is marked **Planned** with the reason.
> Test strategy and the gate rationale: [ADR-0010](../adr/0010-testing-and-ci-gates.md).
> Toolchain: [ADR-0001](../adr/0001-monorepo-and-toolchain.md).
>
> Everything runs on GitHub Actions. There is no other CI and no self-hosted runner. Images are
> built and, on a `v*` tag, pushed to GHCR by `publish-image` (§7) — that is the image
> `deploy/docker-compose.yml` pins with `BERRYDISCO_TAG`. Google Play is still reached by hand (§9).
> Since 2026-12-07 the Electron installers and their update feeds are built by `desktop-package`
> (Linux: AppImage **and** `.deb`) and the Android client by `android-package` (APK signed with
> the upload keystore, §9); since 2026-12-09 the `release` job publishes the GitHub Release on a
> `v*` tag with the `.deb`, the AppImage and the `.apk` among its assets (§8, §11).
> Where this file and [TESTING](../qa/TESTING.md) disagree, TESTING wins and this file is the bug.

---

## 1. Flow

```text
main ──●──────●─────────●──────────●────────●───────
        \    /          \          \        \
         PR (feat/x)     PR         PR       tag v1.1.0 ──► (manual) release
                                                 ├─► GHCR image, multi-arch + SBOM (§7)
                                                 ├─► desktop-package: AppImage + .deb, NSIS,
                                                 │   dmg+zip and their feeds (§8)
                                                 ├─► android-package: APK signed with the
                                                 │   upload keystore (§9)
                                                 ├─► release: GitHub Release with .deb,
                                                 │   .AppImage and .apk assets (§8, §11)
                                                 └─► Play internal track (by hand, §9)
```

- **`main` is always releasable.** Every push and PR runs the four unconditional jobs in §4
  (`changes`, `verify`, `image`, `desktop-e2e`) plus the client-gated `mobile` → `manifest` →
  `apk` → `apk-release` chain; `desktop-package` and `android-package` run on
  `workflow_dispatch` and `v*` tags only, and a `v*` tag also triggers `publish-image` and, once
  those three are green, the `release` job that publishes the GitHub Release. Nothing is deployed
  automatically beyond that release page.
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
  and the steps after it are the checklist in §11. The tag re-runs the gate, publishes the image
  and both package jobs, and finishes with the `release` job (§8): a published GitHub Release (a
  prerelease for `-rc.`) carrying the `.deb`, the AppImage and the `.apk`. A `workflow_dispatch`
  run packs the same artefacts without creating a release, which is the dry run before a tag.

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

Thirteen jobs in `ci.yml`, plus the standalone workflows `audit`, `docs`, `schemathesis`,
`trivy`, `e2e-nightly` and `perf` (§4, last rows). This table is `.github/workflows/ci.yml`
for the `ci.yml` jobs, and nothing is listed here that the workflow is not:

| Job | Trigger | What it runs | Gate |
| --- | --- | --- | --- |
| `changes` | every PR, every push to `main` and every `v*` tag | `dorny/paths-filter` with one filter (`mobile`) over `apps/mobile/**`, `packages/contracts/**`, `packages/design-tokens/**`, `docs/api/openapi.yaml`, `design/tokens.json`, the two generator scripts, the workflow file | No gate; a guard, because a required check skipped by `if:` still reports while one skipped by `paths-ignore` never resolves (§6) |
| `verify` | every PR, every push to `main` and every `v*` tag, with a `postgres:16-alpine` service on `127.0.0.1:55432` | an `ffmpeg` install (the transcode and feature-extraction suites spawn the real binary; the runner image ships none), then `pnpm verify`, then `pnpm coverage` (the same suite instrumented; enforces the `coverage.thresholds` in `vitest.config.ts`, ~11 s), then `pnpm contract:types && git diff --exit-code packages/contracts/src/generated/openapi.d.ts apps/mobile/src/api/schema.g.ts apps/desktop/src/main/api-paths.g.ts`, then `pnpm tokens && git diff --exit-code apps/mobile/src/design/tokens.g.ts packages/design-tokens/dist`, then `pnpm --filter @berrydisco/desktop build`, then `pnpm build` | Blocking; this is the whole JS/TS gate |
| `contract-breaking` | Pull requests only | Fetches the PR base branch, installs the pinned checksum-verified oasdiff 1.42.0 binary (`linux_amd64` tarball checked against the release `checksums.txt`), then runs `scripts/check-contract-breaking.sh` (`oasdiff breaking` against `origin/<base>` with `--fail-on WARN`, TESTING §5). PR-only because a base revision exists there; on a push to `main` base and revision are the same commit. A job rather than a step in `verify`, because oasdiff is a Go binary and `verify` must run in a clean clone with no fetch beyond the lockfile | Reports on every PR; **not yet a required check** (§6) — requiring it is a branch-protection setting, and the name the workflow produces is now `contract-breaking` |
| `image` | after `verify` | `docker build -f deploy/Dockerfile -t berrydisco:ci .`, then `docker run --rm berrydisco:ci node --version`, then `aquasecurity/trivy-action@v0.35.0` scanning the built image for HIGH/CRITICAL fixable findings (`ignore-unfixed: true`, `exit-code: '1'`, `.trivyignore.yaml` exceptions) | Blocking, and a required check (§6). A single-arch build smoke plus the in-path scan (A24, §7): no registry, no SBOM in this job |
| `publish-image` | `v*` tags only, after `verify` and `image` | buildx multi-arch (`linux/amd64,linux/arm64`) `docker/build-push-action`, login with `GITHUB_TOKEN` (`packages: write`), `docker/metadata-action` tags: `sha-<short>`, `vX.Y.Z`, `X.Y`, and `latest` on every tag that is not an `-rc.`; `sbom: true`, `provenance: mode=max`, gha layer cache; Trivy (`aquasecurity/trivy-action@v0.35.0`, HIGH/CRITICAL fixable, exit 1, `.trivyignore.yaml`) scans the exact pushed digest; only a passing scan reaches `cosign sign --yes` on that digest with `id-token: write` (keyless); the image reference is `ghcr.io/<owner>/<repo>` lower-cased from `github.repository` | Blocking on a tag, and it needs `image`, whose scan has already passed on the same-day build. The package is created **private** on first push: make it public once on the package settings page, or an anonymous `docker compose pull` fails |
| `desktop-e2e` | after `verify`, every PR, every push to `main` and every `v*` tag, **not** path-filtered | `xvfb-run -a pnpm test:e2e:desktop`: `electron-builder --dir`, then the nineteen §7.3 tests (eleven spec files; the eleventh is `accessibility-manual`, the automated replacement for the manual §10 keyboard script) against the packaged binary with a real API, worker and the same Postgres service (`berrydisco_e2e`, created by the suite), with 24 `expectAccessible` axe scans over the states they reach; Playwright report, traces and `.e2e/logs` uploaded on failure. The `visual` project is not run here: it needs a composited window (TESTING §7.3) | Blocking |
| `desktop-package` | `workflow_dispatch` and `v*` tags only, after `verify`; **never** on a PR | A three-way matrix of the real packager, one runner per platform: `ubuntu-latest` → `electron-builder --linux AppImage deb`, `windows-latest` → `--win nsis`, `macos-latest` → `--mac dmg zip`, each with `--publish never`, then a `yaml` parse of the feed it wrote (`latest-linux.yml`, `latest.yml`, `latest-mac.yml`) asserting the version and that **every** file the feed lists exists (on Linux that includes the `.deb`, listed second behind the AppImage), then `actions/upload-artifact@v4` (`berrydisco-linux`, `berrydisco-windows-nsis`, `berrydisco-macos`, 14 days). `fail-fast: false`: one platform failing must not cancel the other two | Not a required check and not on PRs: minutes long per platform, and the correctness gate is `verify` + `desktop-e2e`. Advisory in practice, not by `continue-on-error`: a tag whose installer does not build is visible as red |
| `mobile` | gated by `changes` | Node 22 + pnpm, then `pnpm install --frozen-lockfile` **inside `apps/mobile`** (its own hoisted workspace), `pnpm typecheck`, `pnpm exec jest --ci --runInBand --coverage` (75 suites), `expo export --platform web`, `playwright install --with-deps chromium`, then `playwright test` — 17 screen screenshots plus the four mockup reference frames — uploaded as `berrydisco-design-screens`. No Gradle step: this job never sees a merged manifest | Blocking when it runs — a failure propagates to the required `manifest` check, which fails instead of skipping (§6) |
| `manifest` | after `mobile` | JDK 21, then `expo prebuild --platform android --no-install`, `./gradlew :app:processReleaseManifest --no-daemon` (AGP's manifest merger, **release**: the debug source set Expo generates allows cleartext for Metro and is not shipped), then `pnpm run check:manifest` — `scripts/check-generated-manifest.mjs` reads the **merged** manifest under `android/app/build/intermediates/merged_manifests/` and asserts the SECURITY §4.2 controls: cleartext denied, backups off, the exact permission set, none of the blocked permissions granted, no `VIEW` filter, expo-audio's playback service present and unexported, and only the launcher plus the `DUMP`-guarded profile installer exported (M1–M4, M7, M10, M12). On failure the job prints the merged file to the log | **Blocking.** It named controls no other job can report, and an advisory gate on a security control is not a gate. Its first runner run (2026-12-08) failed while asserting the debug merge and was fixed to assert release |
| `apk` | after `mobile` | `expo prebuild --platform android --no-install` (generates the project from `app.config.js`), then Gradle `assembleDebug`; artifact `berrydisco-debug-apk` | Advisory (`continue-on-error`). A compile gate only: the manifest assertions belong to `manifest`. Added with ADR-0018, first green on a runner on 2026-12-08; it is not the shipping artefact. Measured 2026-12-12: **17m50s**, of which 17m50s is `assembleDebug` itself — six native modules (`app`, `expo-modules-core`, `react-native-reanimated`, `react-native-worklets`, `react-native-screens`, `react-native-gesture-handler`) compiled by CMake for all four ABIs |
| `apk-release` | after `mobile`, **in parallel with `apk`** | Gradle `assembleRelease` — the only step that runs R8 and resource shrinking — artifact `berrydisco-release-apk-unsigned` | Advisory: signed with the debug keystore, not the shipping build; skipped, not failed, when the client is unchanged. Measured 2026-12-12: **20m11s** (`assembleRelease`; 48 CMake tasks — configure and build per ABI — plus 97 s in `minifyReleaseWithR8`). It used to run after `apk`, which serialised ~39 min of wall clock per PR touching the client; the two are independent build types and neither consumes the other's artefact, so they now run concurrently. The job stays 4-ABI on purpose: narrowing `-PreactNativeArchitectures` would build in a quarter of the time and stop gating 32-bit ARM and x86 breakage, which today only `android-package` (tag-only) would catch |
| `android-package` | `workflow_dispatch` and `v*` tags only, after `verify`; **never** on a PR and never gated by `changes` | `expo prebuild`, then the merged-manifest assertion repeated (`processReleaseManifest` + `check:manifest`, §9: a tag must not skip the shipping assertion because the client did not change), then the upload keystore reconstructed from the `ANDROID_KEYSTORE_*` secrets (**fail closed**: any secret missing stops the job rather than debug-signing a release asset), `pnpm signing:release` wiring `signingConfigs.release` into the generated `build.gradle`, Gradle `assembleRelease`, and an `apksigner verify --print-certs` step asserting the certificate is `CN=BerryDisco` and not the debug key. The APK is uploaded as `berrydisco-android-apk` renamed to `BerryDisco-<version>.apk` (14 days) | Not a required check and not on PRs, like `desktop-package`. On a tag it is a hard prerequisite of `release`: no signed APK, no release |
| `docs` (standalone `.github/workflows/docs.yml`) | PRs and pushes to `main` touching docs/design paths, and dispatch | `pnpm docs:check`, `node scripts/check-mermaid.mjs` (closed, non-empty fences), `node scripts/check-mermaid.mjs --render` (every block rendered through the pinned `@mermaid-js/mermaid-cli@11.12.0` `mmdc`, exit 1 on a render error), and lychee (`lychee.toml`) over the Markdown for external links | Reports on PRs touching docs; **not a required status check**, so it blocks nothing by itself (the `verify` job's `docs:check` step remains the blocking half) |
| `audit` (standalone `.github/workflows/audit.yml`) | `pull_request`, Mondays 07:00 UTC, dispatch | `pnpm audit:test`, then `pnpm audit:check` against `audit-exceptions.json` in both workspaces (§4.1) | Blocks its own run and fails the PR that introduces an unlisted advisory; **not a required status check** (§6) |
| `e2e-nightly` (standalone `.github/workflows/e2e-nightly.yml`) | Nightly 02:00 UTC, dispatch | Two jobs: `desktop-e2e-nightly` (`xvfb-run -a pnpm test:e2e:desktop` with the Postgres service, retries and report upload on failure) and `compose-smoke` (§4.1: pulls the published `sha-<short>` image for the latest `v*` tag, brings up the shipped `deploy/docker-compose.yml` with `--no-build`, logs in, asserts `/health/ready` with the token, imports a fixture via `scripts/seed-fixtures.ts`, asserts `Range: bytes=0-1023` → 206, uploads compose logs on failure) | Not blocking: scheduled evidence that a flake is a flake, not a red PR; unverified until a hosted run of either job is observed (TESTING §12.1) |
| `perf` (standalone `.github/workflows/perf.yml`) | Mondays 03:00 UTC, dispatch | Builds the image, starts the capped compose overlay (`deploy/loadtest/`), seeds and runs `pnpm bench:load` with `LOADTEST_FAIL_ON_MISS=1` | Not blocking and not on PRs; unverified until a hosted run is observed |
| `schemathesis` (standalone `.github/workflows/schemathesis.yml`) | Nightly 03:30 UTC, dispatch | Builds the image, boots the shipped compose stack, logs in as the seeded admin, runs the pinned Schemathesis (`scripts/schemathesis-requirements.txt`) against `docs/api/openapi.yaml` | Not blocking and not on PRs; unverified until a hosted run is observed |
| `trivy` (standalone `.github/workflows/trivy.yml`) | Mondays 04:00 UTC, dispatch | Builds the image locally and scans it for HIGH/CRITICAL fixable findings (`ignore-unfixed`, `.trivyignore.yaml`, currently no exceptions), failing the run on a finding | Not blocking and schedule-only: a weekly repeat of the scans `ci.yml` already runs in the `image` job and inline in `publish-image` (§7), not the release gate itself; unverified until a hosted run is observed |
| `release` | `v*` tags only, after `publish-image`, `desktop-package` and `android-package`; `contents: write` | Downloads the three package jobs' artefacts **by name** (never download-all: `build-push-action` uploads its own `*.dockerbuild` artefact to the same run and download-artifact fails the step trying to fetch it — observed on the `v0.1.1` tag run, whose release page was created from that run's artefacts with the same upload command), asserts the assets every release must deliver are present (`.deb`, `.AppImage`, `.apk` — a missing one fails the job), builds the notes from the `CHANGELOG.md` section for the tag's version plus an asset table, and creates the GitHub Release with `gh release create` (or `gh release upload --clobber` when re-running), uploading every artefact file including the update feeds and blockmaps. An `-rc.` tag is created as a prerelease | Blocking on a tag by construction: it needs the other three tag jobs, so a red installer or image build means no release page. Not required on PRs: `workflow_dispatch` never reaches it |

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
| `docs` (`lychee`, mermaid fence check) — implemented, with limits | `.github/workflows/docs.yml` runs `pnpm docs:check` (links, anchors, ADR index, status lines), `node scripts/check-mermaid.mjs` (closed, non-empty fences) plus `node scripts/check-mermaid.mjs --render` (every block rendered through the pinned `@mermaid-js/mermaid-cli@11.12.0` `mmdc`, exit 1 on a render error — first local render 2026-12-11: 8/8 blocks, after fixing one real parse error in ARCHITECTURE §5.1) and lychee (`lychee.toml`) for external links; Redocly lint (`pnpm contract:lint`, `redocly.yaml`) runs inside `verify`. Still missing: a hosted run observed green (owner-only O12, §6), and required-check status — the job is not in `required_status_checks` (§6), so its blocking half remains `docs:check` inside `verify` |
| `lint`, `typecheck`, `unit`, `integration` as separate jobs | They run inside `verify`; splitting them buys parallelism and a second Postgres service, and that trade has not been made |
| `contract` as a required check (`oasdiff` + a client regeneration diff) | The `contract-breaking` job runs oasdiff on PRs (§4) and the two regeneration diffs run in `verify`; missing is only the branch-protection setting that requires `contract-breaking` by name (§6) |
| `build-api-image` (buildx multi-arch, SBOM, provenance, Trivy) — implemented, with limits | The build half exists (`publish-image`, §7: multi-arch, SBOM, provenance, cosign). Trivy now runs in the build path (A24): the `image` job scans the built CI image (HIGH/CRITICAL fixable, exit 1, `.trivyignore.yaml` with no exceptions yet) and `publish-image` re-scans the exact pushed digest before cosign signing — a red scan blocks the release. The standalone weekly `trivy.yml` remains as a schedule-only repeat. Worked, not waived (2026-12-11): the first recorded scan found 55 fixable HIGH/CRITICAL (SECURITY §9); a same-day rebuild before the fix showed 51 (16 in the Debian base, 35 in Node's bundled npm — the application tree itself, from the committed lockfile, was already clean). The fix upgraded the Debian packages in the runtime stage (`apt-get upgrade -y`) and removed the package-manager toolchain the runtime never spawns (bundled npm/corepack/yarn and the pnpm store) from the shipped image; the rescan of the rebuilt image (`sha256:6a11df5b…`, Trivy 0.65.0 via the ghcr image, HIGH/CRITICAL, `--ignore-unfixed`, exit 1) found **0 fixable HIGH/CRITICAL**, with `.trivyignore.yaml` still empty. The gate stays blocking at exit 1 — it is green because the image is clean, not because it was loosened. The `audit-exceptions.json` gate (§4.1) covers the npm advisories of the development tree, which the shipped image does not carry |
| `e2e-nightly` (nightly desktop journeys) — implemented, with limits | `.github/workflows/e2e-nightly.yml` re-runs the packaged desktop journeys nightly with retries, and its `compose-smoke` job (A21) pulls the published `sha-<short>` image for the latest `v*` tag, brings up the shipped `deploy/docker-compose.yml` on it (`--no-build`), logs in, asserts `/health/ready` with the token, imports a fixture via `scripts/seed-fixtures.ts`, asserts `Range: bytes=0-1023` → 206, and uploads compose logs on failure. **Open (A21):** no recorded run of that exact sequence (hand or hosted) exists on this tree yet; one observed hosted run of either job additionally remains (owner-only O12, §6) |
| `perf` (weekly capped-stack load) — implemented, with limits | `.github/workflows/perf.yml` runs the existing `scripts/load-test.ts` harness (no k6) against the capped compose overlay weekly (Mondays 03:00 UTC) with `LOADTEST_FAIL_ON_MISS=1`; the gate's bite is proven locally (deliberate-miss run 2026-12-11, exit 1 — TESTING §6, LOAD_TEST §9). Still missing: a hosted run observed (owner-only O12, §6), and a Pi 5 measurement (TESTING §12.1) |
| `schemathesis` (nightly) — implemented, with limits | `.github/workflows/schemathesis.yml` boots the shipped compose stack nightly, logs in as the seeded admin and runs the pinned Schemathesis (`scripts/schemathesis-requirements.txt`) against `docs/api/openapi.yaml`. The contract/example defects that deferred it are fixed in the tree and guarded by `pnpm contract:check` (TESTING §5). Still missing: a hosted run observed; `prism mock` remains uninstalled |
| `audit` (weekly) — exists, blocking via exceptions | `.github/workflows/audit.yml` runs Mondays, on dispatch and on pull requests (root + mobile workspaces) with no `continue-on-error`. `pnpm audit:check` (`scripts/check-audit-exceptions.mjs`) runs `pnpm audit --json` in both workspaces and fails on an unlisted finding, a package/severity/npm-id/dev-flag or version-range mismatch, a stale entry, or a `reviewDate` in the past (advisories with no GHSA id fall back to `npm:<id>`); `pnpm audit:test` unit-tests that matching logic (`node --test`, synthetic reports) and runs in `pnpm verify` on every PR as well as in this workflow. Every accepted advisory lives in [`../../audit-exceptions.json`](../../audit-exceptions.json) with id (GHSA + npm), package, severity, dev flag, workspace, vulnerable/patched ranges, one-line reason, owner and a review date staggered across Jan–Mar 2027 (the 22 root `tar` advisories individually, every three days from 2027-01-14, so no single day expires the set). Measured 2026-12-11: 41 findings — root workspace 32 (8 moderate, 22 high, 2 critical; down from 36 at 2026-12-10 after the `drizzle-orm`/`sharp` upgrades) and `apps/mobile` 9 (8 moderate, 1 high). Fixing a finding means upgrading and deleting its entry in the same commit. What is still missing is a zero-finding run — the exceptions are recorded, not fixed — and required-check status: the job has a `pull_request` trigger and fails that PR's run on an unlisted advisory, but it is not in `required_status_checks` (§6), so branch protection does not by itself block the merge |
| `release` (Play upload) | The GitHub Release half now exists (`release` job, §8: `.deb`, AppImage, `.apk`, feeds and blockmaps on a `v*` tag). What is still missing is the Play upload of the signed AAB (§9) and any `--publish always` from electron-builder, which `gh release create` made unnecessary |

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

**`main` is PR-only, for the owner too.** The mechanism is classic branch protection on
`refs/heads/main`; there is no ruleset (`GET /repos/ToguDV/BerryDisco/rulesets` returns `[]`), so
there is no ruleset bypass actor to remove. Read back on 2026-12-09 with
`GET /repos/ToguDV/BerryDisco/branches/main/protection`:

| Setting | Value | Effect |
| --- | --- | --- |
| `required_pull_request_reviews` | enabled, `required_approving_review_count: 0` | A pull request is required, an approval is not: GitHub forbids approving your own PR and the project has one maintainer (§12) |
| `enforce_admins` | `true` | The owner is bound by the rule; no `Bypassed rule violations` path remains |
| `required_status_checks` | `strict: true`, `changes`, `verify`, `image`, `desktop-e2e`, `manifest` | Branches must be up to date and the five checks must report |
| `allow_force_pushes`, `allow_deletions` | `false` | `main` is neither rewritten nor deleted |
| `required_linear_history` | `true` | Rebase or squash, never a merge commit |
| `restrictions` | `null` | Nobody may push; the pull request is the only way in |

A direct `git push origin main` is refused with `GH006: Protected branch update failed` and
`Changes must be made through a pull request`, followed by the checks it is missing. The owner
merges through a pull request like anyone else.

That makes the rule that follows a hard gate, not advice to whoever configures the repository:
**only require check names the workflow actually produces.** With `ci.yml` as committed those are
`changes`, `verify`, `image`, `desktop-e2e`, `mobile`, `manifest`, `apk`, `apk-release` and (on PRs)
`contract-breaking`. Requiring
`docs`, `lint`, `typecheck`, `unit`, `integration` or `contract` would block every merge, because no
job by those names exists. `contract-breaking` is *producible* on every PR and therefore
requirable, but it is not in the required list above: adding it is a branch-protection setting
change for the owner, recorded here so the name is available when that change is made.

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
  exported component first becomes visible (SECURITY §4.2). `mobile` itself is not in the
  required list above, so its failure is propagated explicitly: `manifest` carries
  `if: ${{ !cancelled() && (needs.mobile.result == 'success' || needs.mobile.result == 'failure') }}`
  and a first step that exits 1 when `needs.mobile.result == 'failure'`. A skipped required check
  satisfies branch protection, so without that step a red `mobile` (typecheck, Jest or the design
  gate) would skip `manifest` and merge green; with it, a red `mobile` makes the required
  `manifest` check fail and the merge is blocked. When the client did not change, `mobile` and
  `manifest` are both skipped and the required check is satisfied as before. Adding `mobile` by
  name to `required_status_checks` would also work (a skipped check satisfies it) but is a
  branch-protection setting change, not a workflow change, and is not needed while the
  propagation above stands; the required list in the table above is unchanged.
- `apk` and `apk-release` are deliberately not required: both are `continue-on-error`, they compile
  the generated project rather than assert anything, and their APKs are signed with the debug
  keystore. Their result is evidence for a human, not a merge gate. (The shipping APK is signed
  with the upload key by `android-package`, a different and tag-only job.)
- The standalone `docs` and `audit` workflows report on PRs (`docs` only on doc paths, `audit`
  on every PR) but are likewise not in the required list above: a red run is visible evidence,
  and branch protection does not merge-gate on either name. `e2e-nightly`, `perf`, `schemathesis`
  and `trivy` never run on a PR, so requiring any of them would block every merge.
- `desktop-package`, `android-package` and `release` are not in the required list because none of
  them runs on a PR (`if:` limits the first two to `workflow_dispatch` and `v*` tags, the last to
  `v*` tags). Requiring any of them would leave every PR waiting for a check that reports nothing
  until the tag exists.
- **There is no docs-only fast path.** A PR touching only `docs/**` still runs `verify` (whose first
  step is the docs check) and `desktop-e2e` (packaging plus nineteen tests). Making a docs PR cheap
  needs a `paths` filter on `desktop-e2e`, which the guard pattern above then has to absorb.

### Changing the protection

`PUT` replaces every field, so send the whole object; a body without `restrictions` fails with a
422 (`"restrictions" wasn't supplied`), and `PATCH` on this path answers 404. Read the result back
after any change:

```bash
gh api --method PUT repos/ToguDV/BerryDisco/branches/main/protection --input protection.json
gh api repos/ToguDV/BerryDisco/branches/main/protection \
  --jq '{enforce_admins, reviews: .required_pull_request_reviews, checks: .required_status_checks.checks}'
```

The `/rulesets` endpoint must stay empty: a ruleset over `refs/heads/main` would be a second,
independent gate whose bypass actors `enforce_admins` does not govern.

## 7. Image publishing

> **Implemented on `v*` tags.** `publish-image` runs after `verify` and `image`, pushes
> `linux/amd64` and `linux/arm64` to `ghcr.io/<owner>/<repo>` (lower-cased, because a Docker
> reference cannot carry an owner's capitals) with an SBOM and `provenance: mode=max`, scans
> the pushed digest with Trivy, and only then signs that digest with cosign (keyless over
> GitHub OIDC). The `image` job already scanned the same-day CI build, so a HIGH/CRITICAL
> fixable finding fails before anything is published (A24, **open**: the local 55→0 rescan is recorded in §7/TESTING §12.1, but no hosted `image`/`publish-image` run has been observed). One manual step remains: confirm
> the package is anonymously pullable (a public repository's package inherits the
> repository's visibility — `v0.1.0` was; a private package fails an anonymous
> `docker compose pull`, and the fix is one setting on the package page).

One image, two entrypoints ([ADR-0003](../adr/0003-postgres-only-state.md)). Published to
`ghcr.io/togudv/berrydisco`.

Tags: `vX.Y.Z` and `X.Y` on a tag, the same `sha-<short>` for traceability, and `latest` on every
tag that is not an `-rc.`. **Nothing is pushed from `main`**, so `latest` never points at an
untagged commit — a floating tag that tracks `main` is a database migration waiting to happen on
someone's NAS. The source of truth is the `publish-image` job in
[`.github/workflows/ci.yml`](../../.github/workflows/ci.yml); this section states the policy, not
the YAML.

Scanning comes before signing, because you sign what you scanned (A24): the `image` job
scans the freshly built CI image, `publish-image` scans the exact pushed digest, and only a
passing scan reaches cosign. The weekly `trivy` job (§4) repeats the scan on a schedule as a
second pair of eyes, not as the release gate. First recorded scan, local 2026-12-11
(`berrydisco:0.1.0`, image id `sha256:91019415…`, Trivy via the ghcr image, HIGH/CRITICAL,
`--ignore-unfixed`): **55 fixable findings — 54 HIGH, 1 CRITICAL**. Worked the same day:
a pre-fix rebuild showed 51 (16 in the Debian base, 35 in Node's bundled npm; the locked
application tree was already clean), `deploy/Dockerfile` gained `apt-get upgrade -y` in the
runtime stage and stopped shipping the package-manager toolchain nothing at runtime spawns
(bundled npm/corepack/yarn, the pnpm store), and the rescan of the rebuilt image
(`sha256:6a11df5b…`) found **0 fixable HIGH/CRITICAL** with `.trivyignore.yaml` still holding
no exceptions — the required `image` check is green because the image is clean, at the same
exit-1 gate. A hosted first run is owner-only observation (O12, §6); SECURITY §9 records
the same baseline.

```bash
trivy image --severity HIGH,CRITICAL --ignore-unfixed --exit-code 1 ghcr.io/togudv/berrydisco:v0.1.0
cosign verify --certificate-identity-regexp 'https://github.com/ToguDV/BerryDisco/.*' \
  --certificate-oidc-issuer https://token.actions.githubusercontent.com \
  "ghcr.io/togudv/berrydisco@${DIGEST}"
```

A CVE with no fixed version (`--ignore-unfixed`) does not block a release, because blocking on it
means shipping nothing for weeks; it goes in the release notes instead.

## 8. Electron

**Built by CI, published by the `release` job.** The `desktop-package` job (§4) is the only place
the installers exist: `ubuntu-latest` builds the AppImage and the `.deb`, `windows-latest` the
NSIS installer and `macos-latest` the DMG plus the mac ZIP. It runs on `workflow_dispatch` and on
a `v*` tag, never on a PR, and every invocation ends in `--publish never`: electron-builder never
publishes by itself. On a tag, `release` downloads the artefacts and attaches them — binaries,
`.deb`, update feeds and blockmaps — to the GitHub Release for that tag (§11); a dispatch run
stops at workflow artefacts, which is what makes it the pre-tag dry run.

The configuration is the `build` block of
[`../../apps/desktop/package.json`](../../apps/desktop/package.json) (there is no
`electron-builder.yml`):

| Key | Value | Why |
| --- | --- | --- |
| `linux.target` | `AppImage`, `deb` | both are release assets since v0.1.1: the AppImage is the no-install download (and the only Linux format `electron-updater` consumes), the `.deb` is the package-manager install for Debian/Ubuntu |
| `linux.artifactName` | `${productName}-${version}.${ext}` | one naming rule for both Linux targets; without it the `.deb` is named from the scoped package name (`@berrydisco/desktop_0.1.0_amd64.deb`). Asset names are API (§8.1) |
| `deb.maintainer` (+ package `homepage`) | `BerryDisco <timeofgetup@gmail.com>` | fpm refuses to build a `.deb` with neither a maintainer nor a homepage; both land in the package control stanza (`Package: berrydisco`) |
| `win.target` | `nsis` | `oneClick: false`, `allowToChangeInstallationDirectory: true` |
| `mac.target` | `dmg`, `zip` | the DMG is what a human installs; the ZIP is the format Squirrel.Mac updates from, which is why both are targets |
| `mac.identity`, `mac.notarize` | `null`, `false` | explicitly unsigned. `identity: null` is the documented opt-out from code signing (`scheme.json` types it `["null", "string"]`), so the build does not depend on which identities happen to be in a runner's keychain; `notarize: false` disables the `@electron/notarize` step, which could not run without Apple credentials anyway |
| `publish` | `provider: github`, `owner: ToguDV`, `repo: BerryDisco`, `releaseType: draft` | the repository that also publishes `ghcr.io/togudv/berrydisco` (§7) and, since v0.1.1, the GitHub Release the `release` job creates along with its assets. The provider's job today is only to make electron-builder write the update feeds in this directory; the release page itself is created by `gh release create` in `release`, never by a `--publish always` here, so a human-visible tag is what goes live |
| `executableName` | `berrydisco` | the binary under `release/linux-unpacked/` is what the E2E suite launches |

Locally, `pnpm smoke:desktop` (`scripts/smoke-desktop-package.mjs`, [TESTING §7.4](../qa/TESTING.md))
builds the same unpacked layout with `package:dir`, asserts the asar carries the main, preload
and renderer entries and the `apps/desktop/package.json` version, launches the binary hidden
(ADR-0020) for a 5 s hold, and — with `--cold-start=N` — measures spawn→first-harness-IPC times. It needs
a display (`xvfb-run -a` headless) and is **not** a `verify` step or a CI job: packaging plus a
display do not belong in the per-PR gate, and the matrix above remains the installer/feed
evidence on dispatch and tags. Its 2026-12-10 cold-start median (475 ms to first harness IPC, five runs) is recorded
as a this-host measurement in TESTING §7.4, not as a gate.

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
when `version` does not match `apps/desktop/package.json`, or when **any** file it lists was not
built — with the `.deb` target the feed lists two files, the AppImage first and the `.deb` second,
and `path` still names the AppImage, which is what keeps `electron-updater` on the AppImage.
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
| `release/BerryDisco-0.1.0.deb` (measured 2026-12-09, `--linux AppImage deb`) | 104,274,836 bytes; `dpkg-deb -f` reports `Package: berrydisco`, the configured maintainer and homepage; the package installs the binary under `/opt/BerryDisco/` with hicolor icons and a desktop entry. In that build's `latest-linux.yml` the AppImage is `files[0]` and `path`, the `.deb` is `files[1]` |

**Not verified on this host.** NSIS needs wine (`which wine` and `which wine64` are both empty), and
the DMG needs `sips`, `codesign` and `hdiutil`: `electron-builder --mac dmg zip` stops here at
`spawn sips ENOENT`, which is why the mac measurement above comes from the `zip` target alone. The
ZIP is not a shipping artefact — it is the piece of the mac target that this host can produce, and
it exists to prove `latest-mac.yml`. Both the DMG and NSIS belong to the matrix, and neither has
been observed on a GitHub runner from here yet, so TESTING §2 keeps them off the blocking list and
The "never built" half of that sentence stays true until a `workflow_dispatch` run is linked here.

### 8.2 Auto-update (M3)

Auto-update is wired in the main process ([ADR-0022](../adr/0022-desktop-auto-update.md),
2026-12-10): `electron-updater` (^6.8.11) is a runtime dependency of `apps/desktop`, and
`src/main/auto-update.ts` implements the full §8.2 list — `autoDownload: true`,
`autoInstallOnAppQuit` on only for a signed build, a check on launch and every 6 h,
`allowPrerelease` true only for
`-rc.` builds, the resolved feed URL logged (`autoupdate.checking`, as a scheme-less `feedPath`
so it survives the logger's path redaction), and a native unsigned-build dialog shown before an
install. That dialog was described below as already existing; it was not in the tree (the only
`dialog` uses were the file-open dialogs), so it is implemented with this slice in
`main/index.ts`, injected into the policy module. An unsigned build never arms install-on-quit
and `autoInstallOnAppQuit` is also turned off before the dialog opens — electron-updater registers
its quit installer in the same tick as the download event — so closing the app while the question
is still on screen installs nothing. Declining it — the default button is `Later` — lands in
`autoupdate.install.deferred` and leaves install-on-quit off, and even quitting while the dialog
is open cannot install silently at the next quit; only the explicit `Install update` button
reaches `quitAndInstall()`. The policy (6 h scheduling,
single-flight checks, `-rc.` gating, dialog outcomes, error logging) is unit-tested against a
fake updater in `auto-update.test.ts`; nothing runs unpackaged, and
`BERRYDISCO_AUTO_UPDATE=off` disables it for the E2E journeys. The publish half already exists
since v0.1.1 — the `release` job attaches the three feeds, their assets and blockmaps to the
GitHub Release whose tag equals `version` in each feed, because a feed that points at a release
with a different tag is silently never offered to clients. Still missing, both deferred by the
owner on 2026-12-10 as a procurement problem rather than engineering work: a Developer ID on
macOS, because Squirrel.Mac refuses to install an unsigned update and an unnotarized arm64
build does not launch at all; and one executed run of the rollback procedure below on a real
install, which is the gate the milestone already names. Until signing exists the wiring is
unexecuted against a real install, and no doc here claims otherwise.

**Timing (authoritative: [`../product/ROADMAP.md`](../product/ROADMAP.md)).** Auto-update ships in
**M3**, not at `1.0.0`: M2 produces the feed and the packaging matrix exercises it, M3 consumes it.
A silent self-replacing client is not acceptable before the rollback story below has been executed
once on a real install.

Code signing status:

| Platform | M2 | Later |
| --- | --- | --- |
| Windows | Unsigned; users see SmartScreen "unrecognised app" | EV/OV certificate via `CSC_LINK` + `CSC_KEY_PASSWORD` |
| macOS | Unsigned **and unnotarized**, built by `desktop-package` on `macos-latest` — arm64 builds refuse to launch without a manual quarantine removal | Developer ID + `notarize` with `APPLE_ID`, `APPLE_APP_SPECIFIC_PASSWORD`, `APPLE_TEAM_ID` |
| Linux | Unsigned AppImage and `.deb` (normal) | unchanged |

macOS signing is deferred until a Developer ID exists (no date; the owner confirmed on 2026-12-10 that
this is a procurement problem, not an engineering one); the deferral is recorded in
[`../product/PRODUCT_SPEC.md`](../product/PRODUCT_SPEC.md) §6.1. Windows signing is deferred on the
same terms and date.

The macOS DMG exists as a build product; that is not the same as supporting the platform. Because
unsigned arm64 binaries do not start, a DMG that is ever published must be labelled "requires
manual approval" in the release notes, and the artefact is evidence that the target builds, not a
supported download. Signing and notarisation wait for a Developer ID to exist, which is a
procurement problem, not an engineering one. The mitigation humans see is an explicit dialog, not a
silent install experience: before a downloaded unsigned update is installed, the main process
shows a modal naming the build as unsigned (`This build is unsigned.`, `Install update` /
`Later`, default `Later`), and declining also disarms install-on-quit so the update is not
installed silently at the next quit (ADR-0022). This replaced an earlier version of this
paragraph that described a first-launch modal and a permanent About-panel `unsigned build`
label: neither was in the tree, and this paragraph no longer claims them. No security theatre,
no hiding it.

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

> **The APK is built and signed by CI; Play is still reached by hand.** On a `v*` tag (or a manual
> dispatch) `android-package` asserts the merged manifest, reconstructs the upload keystore from
> secrets, signs `assembleRelease` with it, verifies the certificate with `apksigner`, and uploads
> `BerryDisco-<version>.apk` as the release asset (§8). The `apk` / `apk-release` jobs remain
> advisory compile gates on pushes and PRs, signed with the debug key and never shipped. What is
> still performed by hand is the Play upload below.

Keystore: generated once (2026-12-09, PKCS12, RSA 4096, 10 000 days, alias `upload`; in PKCS12 the
key password is the store password), kept locally at `~/berrydisco-upload.jks` and in the
maintainer's password manager, and uploaded as the `ANDROID_KEYSTORE_*` GitHub secrets. Never in
the repo, never in an artifact. Losing it means a new Play listing — back it up before the first
tag that ships it.

```bash
keytool -genkeypair -v -keystore ~/berrydisco-upload.jks -keyalg RSA -keysize 4096 \
  -validity 10000 -alias upload
base64 -w0 ~/berrydisco-upload.jks | pbcopy     # → ANDROID_KEYSTORE_BASE64
```

CI reconstructs it at build time (the file is gitignored, along with `android/key.properties`),
then `pnpm signing:release` (`apps/mobile/scripts/apply-release-signing.mjs`) wires a
`signingConfigs.release` into the **generated** `android/app/build.gradle` — the Expo template
otherwise points the release build type at the debug config and never reads `key.properties` at
all. The script asserts each anchor it rewrites occurs exactly once, so a template change fails
the build instead of silently debug-signing the asset; with no `key.properties` present the
release build type falls back to debug signing, which is the local-dev behaviour and the reason
`android-package` refuses to run when any secret is empty:

```bash
echo "$ANDROID_KEYSTORE_BASE64" | base64 -d > android/upload.jks
printf 'storeFile=../upload.jks\nstorePassword=%s\nkeyAlias=upload\nkeyPassword=%s\n' \
  "$ANDROID_KEYSTORE_PASSWORD" "$ANDROID_KEY_PASSWORD" > android/key.properties
pnpm signing:release   # apps/mobile; patches the generated android/app/build.gradle
```

The produced APK's certificate is the check that counts: `apksigner verify --print-certs` must
report the upload key's DN (`CN=BerryDisco, …`), not `CN=Android Debug`. `android-package`
enforces exactly that before uploading.

Version: the Expo config carries both halves — `version` is the name and `android.versionCode`
the number, set to `major*10000 + minor*100 + patch` (`0.1.1` → `101`). The formula is monotonic,
readable, and leaves room for 99 patch releases per minor version. `expo prebuild` copies both
into the generated project, so a release is a config bump, not a Gradle flag.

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
| `GITHUB_TOKEN` | every job; `publish-image` (package write on a tag; `id-token: write` is used by keyless cosign, not a stored secret) and `release` (`contents: write` to create the GitHub Release and upload its assets) | Automatic, per run |
| `ANDROID_KEYSTORE_BASE64` | `android-package` (§9): base64 of the PKCS12 upload keystore, reconstructed on the runner and never uploaded as an artefact | Not rotatable. Losing it means a new app listing; Play *may* grant a key upgrade, do not rely on it |
| `ANDROID_KEYSTORE_PASSWORD` | `android-package` (§9) | Change only with a keystore re-export; old APKs must stay installable (equal to the key password in PKCS12) |
| `ANDROID_KEY_PASSWORD` | `android-package` (§9) | Same |
| `PLAY_SERVICE_ACCOUNT_JSON` | Planned `release` | GCP IAM key: rotate every 90 days, revoke then create, never overlap two live keys |
| `COSIGN_*` | none: `publish-image` signs keyless over GitHub OIDC | Nothing to rotate. A pinned key would need an offline ceremony — not planned |
| `RESTIC_PASSWORD` | operator only, never CI | `restic key add` then `restic key remove`; a lost password means an unreadable backup |

Most of `ci.yml` needs no repository secret: it installs from the lockfile, runs the suite against
a service container and builds an image it never pushes. The exceptions are the three
`ANDROID_KEYSTORE_*` secrets `android-package` consumes (§9) — the job fails closed without them —
and the per-run `GITHUB_TOKEN`. Any further secret added to a workflow (the Play service account
when that upload is automated) belongs here in the same commit.

`POSTGRES_PASSWORD`, `JWT_SECRET` and `ADMIN_PASSWORD` are runtime secrets, not CI secrets: they
live in `deploy/.env` on the host (mode `0600`) and are rotated per [`RUNBOOK.md`](RUNBOOK.md).
They must never appear in a workflow file, a log, or an issue.

## 11. Release checklist

The tag does the publishing; the checklist is what a human verifies around it. A `v*` tag re-runs
the whole workflow and adds `publish-image`, `desktop-package`, `android-package` and finally
`release`, which creates the GitHub Release with its notes taken from the `CHANGELOG.md` section
for the tag's version. Before tagging, a `workflow_dispatch` run packs the same artefacts
(`desktop-package` + `android-package`) against `main` — the dry run that proves the three
required assets build before a release depends on them.

- [ ] `main` is green: `verify`, `image`, `desktop-e2e` and, when the client changed, `mobile` and
      `manifest` passed on the exact commit being tagged; the dispatch dry run's `desktop-package` and
      `android-package` are green too
- [ ] `CHANGELOG.md` Unreleased section rewritten in user language and dated (the `release` job
      extracts this section verbatim into the release notes, under a `## [X.Y.Z]` heading)
- [ ] Version bumped in every `package.json`, in `packages/contracts/src/index.ts`
      (`SERVER_VERSION`), in `apps/api/src/cli.ts`, in `apps/mobile/app.config.js` and in
      `.env.example` (`BERRYDISCO_TAG`)
- [ ] The Android `versionCode` matches `major*10000+minor*100+patch`
- [ ] Contract diff reviewed by eye, and the PR's `contract-breaking` job (oasdiff against the
      base branch, §4) is green: `/api/v1` is frozen, so any breaking change is a new ADR
- [ ] Generated artefacts current: `pnpm contract:types` and `pnpm tokens` produce no diff
      (`pnpm verify` already proves this); `packages/db/src/schema-snapshot.json` is likewise
      current after any migration — proven by `pnpm test` (the schema-snapshot suite), not
      by a `git diff` step; regenerate with `pnpm schema:snapshot`
- [ ] Migration present and tested against a dump of a real library (`pg_restore` then boot)
- [ ] Release notes include: upgrade order (`api` before `worker`), backup step, known issues
- [ ] Unsigned-build warning text is accurate for this version (Electron)
- [ ] Android release tested on a physical device on the internal track for 24 h
- [ ] `desktop-package` built the installers and their feeds for the tag being released
      (`latest.yml`, `latest-mac.yml`, `latest-linux.yml`; the job asserts every file each feed
      lists was built, including the `.deb`, §8), and `android-package` produced the signed APK
      (`apksigner` reports the upload key, not the debug key, §9)
- [ ] Electron `-rc.1` installed on the maintainer machine for 24 h before the stable tag
- [ ] Tag pushed: `git tag -a v1.1.0 -m "v1.1.0" && git push origin v1.1.0`
- [ ] `publish-image` pushed the multi-arch image and signed its digest; `docker pull
      ghcr.io/togudv/berrydisco:v1.1.0` works without credentials (on a machine that is not logged
      in to GHCR). A private package is the one thing this can hide; set it public on the package
      page.
- [ ] The GitHub Release the `release` job published is read end to end: notes are the dated
      `CHANGELOG.md` section, and the assets include `BerryDisco-<version>.deb`,
      `BerryDisco-<version>.AppImage` and `BerryDisco-<version>.apk` (the job asserts all three
      before creating anything), the Windows/macOS installers, the three update feeds and their
      blockmaps — the feeds pointing at this tag are what will feed auto-update (§8.2)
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
| Branch protection on `main` | Classic protection, no ruleset: PR required with 0 approvals; `enforce_admins: true`, so there is no bypass and the owner merges through a PR; require `changes`, `verify`, `image`, `desktop-e2e` and `manifest` (§6 — skipped, not absent, when the client is unchanged; a failed `mobile` fails `manifest` instead of skipping it, so a red mobile still blocks); branches up to date; linear history; no force-push, no deletion | The required names must be the ones the workflow actually produces, or every merge waits forever. An approval count above 0 would also block every merge: GitHub forbids self-approval and there is one maintainer. `desktop-package` is deliberately not required: it only runs on a tag |
| Private vulnerability reporting | Enabled (Settings → Code security) | `SECURITY.md` and the issue-form config both send reports to `/security/advisories/new`; disabled, that link is a dead end |
| Dependabot alerts and security updates | Enabled | `.github/dependabot.yml` only covers version updates |
| Actions → Workflow permissions | Read-only by default, with `publish-image` requesting `packages: write` and `id-token: write` per job and `release` requesting `contents: write` | A workflow that ever needs more says so in its job, not in a repository-wide toggle |
| Actions → Allow GitHub Actions to create pull requests | Off | Nothing here opens PRs; electron-builder always runs `--publish never`, and the only publish is the `release` job's own `gh release` calls on a tag |
| GHCR package visibility | Public — inherited from the public repository on the first `v*` tag | An anonymous `docker compose pull` is what an operator does first. On a private package (possible when the repository is private or an org policy says so) that pull is `unauthorized` (§7) |
| Topics / description | whatever the repository is; not enforced | Discoverability only |

There is no `CODEOWNERS` and no approving-review requirement: the project has one maintainer, and a
required approval from someone who does not exist would block every merge. The pull request itself
is required (§6) — it is what runs the checks before `main` moves — and the owner has the same
path as a contributor.
