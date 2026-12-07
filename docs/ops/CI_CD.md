# CI/CD

> Status: **partly implemented (2026-12-05).** `.github/workflows/ci.yml` exists and is the truth
> for §4, §5 and §6 below; everything not in that file is marked **Planned** with the reason.
> Test strategy and the gate rationale: [ADR-0010](../adr/0010-testing-and-ci-gates.md).
> Toolchain: [ADR-0001](../adr/0001-monorepo-and-toolchain.md).
>
> Everything runs on GitHub Actions. There is no other CI and no self-hosted runner. Images are
> built, not pushed; GHCR, GitHub Releases and Google Play are the *intended* targets (§7–§9) and
> are reached by hand today.
> Where this file and [TESTING](../qa/TESTING.md) disagree, TESTING wins and this file is the bug.

---

## 1. Flow

```text
main ──●──────●─────────●──────────●────────●───────
        \    /          \          \        \
         PR (feat/x)     PR         PR       tag v1.1.0 ──► (manual) release
                                                 ├─► GHCR image (by hand, §7)
                                                 ├─► GitHub Release (Electron, by hand, §8)
                                                 └─► Play internal track (by hand, §9)
```

- **`main` is always releasable.** Every push and PR runs the eight jobs in §4. Nothing is built
  into a registry and nothing is deployed automatically.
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
  and the steps after it are the checklist in §11 — there is no `release` workflow.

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

Eight jobs. This table is `.github/workflows/ci.yml`, and nothing is listed here that the workflow
does not run:

| Job | Trigger | What it runs | Gate |
| --- | --- | --- | --- |
| `changes` | every PR and push to `main` | `dorny/paths-filter` with one filter (`mobile`) over `apps/mobile/**`, `packages/contracts/**`, `packages/design-tokens/**`, `docs/api/openapi.yaml`, `design/tokens.json`, the two generator scripts, the workflow file | No gate; a guard, because a required check skipped by `if:` still reports while one skipped by `paths-ignore` never resolves (§6) |
| `verify` | every PR and push to `main`, with a `postgres:16-alpine` service on `127.0.0.1:55432` | `pnpm verify`, then `pnpm contract:types && git diff --exit-code packages/contracts/src/generated/openapi.d.ts apps/mobile/src/api/schema.g.ts`, then `pnpm tokens && git diff --exit-code apps/mobile/src/design/tokens.g.ts packages/design-tokens/dist`, then `pnpm --filter @berrydisco/desktop build`, then `pnpm build` | Blocking; this is the whole JS/TS gate |
| `image` | after `verify` | `docker build -f deploy/Dockerfile -t berrydisco:ci .`, then `docker run --rm berrydisco:ci node --version` | Blocking. A build smoke only: single arch, no registry, no SBOM, no scan |
| `desktop-e2e` | after `verify`, every PR and push, **not** path-filtered | `xvfb-run -a pnpm test:e2e:desktop`: `electron-builder --dir`, then the six §7.3 journeys against the packaged binary with a real API, worker and the same Postgres service (`berrydisco_e2e`, created by the suite); Playwright report, traces and `.e2e/logs` uploaded on failure | Blocking |
| `mobile` | gated by `changes` | Node 22 + pnpm, then `pnpm install --frozen-lockfile` **inside `apps/mobile`** (its own hoisted workspace), `pnpm typecheck`, `pnpm exec jest --ci --runInBand` (53 suites), `expo export --platform web`, `playwright install --with-deps chromium`, then `playwright test` — 17 screen screenshots plus the four mockup reference frames — uploaded as `berrydisco-design-screens`. No Gradle step: this job never sees a merged manifest | Blocking when it runs |
| `manifest` | after `mobile` | JDK 21, then `expo prebuild --platform android --no-install`, `./gradlew :app:processDebugManifest --no-daemon` (AGP's manifest merger), then `pnpm run check:manifest` — `scripts/check-generated-manifest.mjs` reads the **merged** manifest under `android/app/build/intermediates/merged_manifests/` and asserts the SECURITY §4.2 controls: cleartext denied, backups off, the exact permission set, no `VIEW` filter, expo-audio's playback service present and unexported, no extra exported component or provider (M1–M4, M7, M10, M12) | **Blocking.** The controls it names are the ones no other job can report, and an advisory gate on a security control is not a gate |
| `apk` | after `mobile` | `expo prebuild --platform android --no-install` (generates the project from `app.config.js`), then Gradle `assembleDebug`; artifact `berrydisco-debug-apk` | Advisory (`continue-on-error`). A compile gate only: the manifest assertions belong to `manifest`. Added with ADR-0018 and **not yet observed on a runner from this host** |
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
| `build-api-image` (buildx multi-arch, SBOM, provenance, Trivy) | The real job is single-arch `docker build`; nothing is pushed, so there is no image for Trivy or cosign to look at |
| `e2e` (nightly compose smoke) | No cron entry, no seeded compose stack, no `sha-` images to pull |
| `perf` (nightly k6) | No k6 scripts; §6 of TESTING is one recorded local run |
| `schemathesis` (nightly) | Not installed; no fixture database |
| `audit` (weekly) | `pnpm audit` is not wired anywhere and there is no `audit-exceptions.json` |
| `release` (image publish + cosign, Electron publish, AAB → Play) | No `v*` workflow; §7–§9 are run by hand and §11 is the checklist |

## 5. No task runner: how the workspace is driven

**Turborepo is not a dependency of this repository** — there is no `turbo.json`, no `.turbo`
directory and no `--filter=...[origin/main]` anywhere in `package.json` or the workflow. ADR-0001
records the decision and its amendment. What replaced it:

| Need | What does it today |
| --- | --- |
| "Run everything" | `pnpm verify`, which is a literal `&&` chain in root `package.json` (§4, TESTING §9) |
| Per-package tasks | Root scripts that shell out (`pnpm --filter @berrydisco/desktop build`) or run `tsc`/`eslint`/`vitest` over the whole workspace at once |
| Change detection | `dorny/paths-filter` for the one expensive job (`mobile`). `lint`, `typecheck` and `test` are not incremental and not filtered: a one-line change pays the full ~20 s Vitest run |
| Caching | `actions/setup-node` with `cache: pnpm` (and `cache-dependency-path: apps/mobile/pnpm-lock.yaml` for the client); an `actions/cache` entry for `~/.cache/electron`; `gradle/actions/setup-gradle` for the native build |

`apps/api` and `apps/worker` have no `scripts` block of their own: their entrypoints are root
scripts (`pnpm dev:api`, `pnpm start:worker`, …) that run `tsx` against `apps/*/src`. A per-package
task runner would add a config file to express a graph that has four edges.

## 6. Required checks and the mobile guard

Branch protection lives in repository settings, not in this repository, so treat this section as
the instruction for whoever configures it: **only require check names the workflow actually
produces.** With `ci.yml` as committed those are `changes`, `verify`, `image`, `desktop-e2e`,
`mobile`, `manifest` and `apk-release`. Requiring `docs`, `lint`, `typecheck`, `unit`, `integration`
or `contract` would block every merge, because no job by those names exists.

- `verify`, `desktop-e2e` and `image` run on every PR and every push to `main`, so they always
  report. `desktop-e2e` is deliberately **not** path-filtered: a skipped required check never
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
- **There is no docs-only fast path.** A PR touching only `docs/**` still runs `verify` (whose first
  step is the docs check) and `desktop-e2e` (packaging plus six journeys). Making a docs PR cheap
  needs a `paths` filter on `desktop-e2e`, which the guard pattern above then has to absorb.

## 7. Image publishing

> **Not implemented.** The `image` job builds `deploy/Dockerfile` on one architecture and runs
> `node --version` inside it. It does not log in to a registry, push, produce an SBOM, scan or sign.
> The YAML below is the target state for the first tagged release; until it lands, publishing is a
> human running these commands on a workstation ([`DEPLOYMENT.md`](DEPLOYMENT.md) has the local
> build). The tags, `latest` rule and signing order are the policy; the pipeline is the gap.

One image, two entrypoints ([ADR-0003](../adr/0003-postgres-only-state.md)). Published to
`ghcr.io/berrydisco/berrydisco`.

```yaml
- uses: docker/setup-buildx-action@v3
- uses: docker/login-action@v3
  with: { registry: ghcr.io, username: "${{ github.actor }}", password: "${{ secrets.GITHUB_TOKEN }}" }
- id: meta
  uses: docker/metadata-action@v5
  with:
    images: ghcr.io/berrydisco/berrydisco
    tags: |
      type=sha,format=short,prefix=sha-
      type=semver,pattern={{version}}
      type=semver,pattern={{major}}.{{minor}}
      type=raw,value=latest,enable=${{ startsWith(github.ref, 'refs/tags/v') && !contains(github.ref, '-rc.') }}
- uses: docker/build-push-action@v6
  with:
    context: .
    file: deploy/Dockerfile
    platforms: linux/amd64,linux/arm64
    push: ${{ startsWith(github.ref, 'refs/tags/v') || github.ref == 'refs/heads/main' }}
    tags: ${{ steps.meta.outputs.tags }}
    labels: ${{ steps.meta.outputs.labels }}
    sbom: true
    provenance: mode=max
    cache-from: type=gha
    cache-to: type=gha,mode=max
```

Tags: `sha-<short>` on every `main` build (never deployed by anything), `vX.Y.Z` and `X.Y` on
tags, `latest` only on stable tags. **`latest` never points at `main`** — a floating tag that
tracks `main` is a database migration waiting to happen on someone's NAS.

Scanning and signing, in this order, because you sign what you scanned:

```bash
trivy image --severity HIGH,CRITICAL --ignore-unfixed --exit-code 1 ghcr.io/berrydisco/berrydisco:v1.0.0
cosign sign --yes ghcr.io/berrydisco/berrydisco@${DIGEST}
cosign verify --certificate-identity-regexp 'https://github.com/berrydisco/berrydisco/.*' \
  --certificate-oidc-issuer https://token.actions.githubusercontent.com \
  ghcr.io/berrydisco/berrydisco@${DIGEST}
```

Cosign is **optional at M1 and required before the first public release**; keyless OIDC signing
needs `permissions: id-token: write`. Trivy runs with `--exit-code 1` on tag builds and advisory
on `main`. A CVE with no fixed version (`--ignore-unfixed`) does not block a release, because
blocking on it means shipping nothing for weeks; it goes in the release notes instead.

## 8. Electron

> **Manually run.** No job publishes Electron artefacts; `desktop-e2e` packages with
> `electron-builder --dir` and stops there. The `electron-builder` configuration is the `build`
> block of `apps/desktop/package.json` (there is no `electron-builder.yml`), and it configures the
> Linux and Windows targets named below.

```bash
cd apps/desktop
pnpm exec electron-builder --publish always   # GH_TOKEN in env; targets from package.json "build"
```

Configured artifacts (`apps/desktop/package.json` → `build`; there is no `electron-builder.yml`):
Linux `AppImage` and Windows `nsis`. **macOS has no target configured**, and no publish provider is
set either: `provider: github` with release type `draft` is the plan below, not the config, so
`--publish always` currently has nothing to publish with. `electron-updater` is **not** a
dependency of the desktop app, which is why auto-update is described as M3 behaviour.

Auto-update (target, none of it implemented): `autoDownload: true`, `autoInstallOnAppQuit: true`,
checks on launch and every 6 h, `allowPrerelease` true only for builds tagged `-rc.`. When it
ships, `electron-updater` reads `latest.yml` / `latest-mac.yml` from the release and renaming an
asset breaks the feed silently, so asset names become API. The first public release is gated on
the rollback story below being true, not on the updater working.

**Timing (authoritative: [`../product/ROADMAP.md`](../product/ROADMAP.md)).** Auto-update ships in
**M3**, not at `1.0.0`: M2 must produce the release feed and exercise it, and today neither the
feed nor the client half exists (no publish provider, no `electron-updater`). A silent
self-replacing client is not acceptable before the rollback story below has been executed once on
a real install.

Code signing status:

| Platform | M2 | Later |
| --- | --- | --- |
| Windows | Unsigned; users see SmartScreen "unrecognised app" | EV/OV certificate via `CSC_LINK` + `CSC_KEY_PASSWORD` |
| macOS | Unsigned **and unnotarized** — arm64 builds refuse to launch without a manual quarantine removal | Developer ID + `notarize` with `APPLE_ID`, `APPLE_APP_SPECIFIC_PASSWORD`, `APPLE_TEAM_ID` |
| Linux | Unsigned AppImage (normal) | unchanged |

macOS signing is deferred until a Developer ID exists (no date); the deferral is recorded in
[`../product/PRODUCT_SPEC.md`](../product/PRODUCT_SPEC.md) §6.1.

Because unsigned macOS arm64 binaries do not start, **M2 ships Linux and Windows first**; no macOS
target is configured in `apps/desktop/package.json` at all, so nothing is built for it yet. If one is
added before a Developer ID exists, it must be published labelled "requires manual approval" in the
release notes. Signing and
notarisation wait for a Developer ID to exist, which is a procurement problem, not an engineering
one. The mitigation humans see is an explicit dialog, not a silent install experience: on first
launch of an unsigned build the main process shows a modal naming the build as unsigned, states the
SHA-256 of the running executable and links to the release page, and the About panel permanently
shows `unsigned build`. No security theatre, no hiding it.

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
| `GITHUB_TOKEN` | `verify`, `image` (nothing is pushed today; the token is what a future push would use) | Automatic, per run |
| `ANDROID_KEYSTORE_BASE64` | Planned `release` (Android); no workflow uses it yet | Not rotatable. Losing it means a new app listing; Play *may* grant a key upgrade, do not rely on it |
| `ANDROID_KEYSTORE_PASSWORD` | Planned `release` | Change only with a keystore re-export; old AABs must stay installable |
| `ANDROID_KEY_PASSWORD` | Planned `release` | Same |
| `PLAY_SERVICE_ACCOUNT_JSON` | Planned `release` | GCP IAM key: rotate every 90 days, revoke then create, never overlap two live keys |
| `COSIGN_*` | Planned `release` | Keyless: nothing to rotate. A pinned key would need an offline ceremony — not planned |
| `RESTIC_PASSWORD` | operator only, never CI | `restic key add` then `restic key remove`; a lost password means an unreadable backup |

The `ci.yml` file itself needs no repository secret: it installs from the lockfile, runs the suite
against a service container and builds an image it never pushes. Any secret added to a workflow
(the Android keystore, the Play service account, `GH_TOKEN` for `electron-builder`) belongs here in
the same commit.

`POSTGRES_PASSWORD`, `JWT_SECRET` and `ADMIN_PASSWORD` are runtime secrets, not CI secrets: they
live in `deploy/.env` on the host (mode `0600`) and are rotated per [`RUNBOOK.md`](RUNBOOK.md).
They must never appear in a workflow file, a log, or an issue.

## 11. Release checklist

Run by hand: there is no `release` workflow, so every box below is a human step.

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
- [ ] Electron `-rc.1` installed on the maintainer machine for 24 h before the stable tag
- [ ] Tag pushed: `git tag -a v1.1.0 -m "v1.1.0" && git push origin v1.1.0`
- [ ] Draft GitHub Release read end to end, then published (this is what feeds auto-update)
- [ ] `cosign verify` on the published image digest succeeds
- [ ] Post-release: `docker compose pull && up -d` on the reference host, `health/ready` green, one
      upload and one seek verified from each client
