# CI/CD

> Status: documentation-first. Workflows are M1 deliverables; this file is their specification and
> the human checklist that wraps them. Test strategy and the gate rationale:
> [ADR-0010](../adr/0010-testing-and-ci-gates.md). Toolchain: [ADR-0001](../adr/0001-monorepo-and-toolchain.md).
>
> Everything runs on GitHub Actions. There is no other CI, no self-hosted runner, and no
> deployment target beyond GHCR + GitHub Releases + Google Play.

---

## 1. Flow

```text
main ──●──────●─────────●──────────●────────●───────
        \    /          \          \        \
         PR (feat/x)     PR         PR       tag v1.1.0 ──► release job
                                                 ├─► GHCR image (multi-arch)
                                                 ├─► GitHub Release (Electron)
                                                 └─► Play internal track (Android)
```

- **`main` is always releasable.** Every push to `main` builds and pushes an image tagged
  `sha-<short>`; nothing else is deployed automatically.
- **Branches**: `feat/<slug>`, `fix/<slug>`, `docs/<slug>`, `chore/<slug>`. Short-lived, squash
  merged, deleted. No `develop`, no release branches; a hotfix is a patch tag off `main`.
- **Commits**: Conventional Commits, enforced by a `commitlint` pre-commit hook and by the PR
  title check. Types: `feat, fix, perf, refactor, docs, test, build, ci, chore, revert`. Scopes:
  `api, worker, desktop, mobile, contracts, db, tokens, deploy, docs`.
- **PRs**: one concern each. Docs and the code they describe move together (see `AGENTS.md`). A PR
  that changes `packages/contracts` must include the regenerated Dart and TypeScript clients in the
  same commit — CI verifies this, it does not fix it.
- **Releases**: annotated tag `vX.Y.Z` on `main`; the release job does the rest. Tagging is a
  human action, never a scheduled one.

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

The release job drafts the entries from the commit range (`git log --no-merges --pretty='%s'
v1.0.0..HEAD`) into a `CHANGELOG.draft.md` artifact. The maintainer rewrites it in the release PR
in user language — "import no longer stalls on files with no album tag", not "fix worker".
Commit titles are a changelog *input*, not the changelog. Entries never say "various fixes".

## 4. Pipeline

| Job | Trigger | What it runs | Cache | Gate |
| --- | --- | --- | --- | --- |
| `docs` | every PR, push to `main` | `lychee --offline` for internal links, `mmdc` render of every mermaid block, `redocly lint docs/api/openapi.yaml` | pnpm store | Blocking |
| `lint` | PR, `main` | `pnpm turbo run lint --filter=...[origin/main]` (eslint + `prettier --check`) | `.turbo`, pnpm store | Blocking |
| `typecheck` | PR, `main` | `pnpm turbo run typecheck --filter=...[origin/main]` (`tsc --noEmit`, strict) | `.turbo` | Blocking |
| `unit` | PR, `main` | `pnpm turbo run test --filter=...[origin/main]` (vitest, coverage floor on `packages/*`) | `.turbo`, vitest | Blocking |
| `integration` | PR, `main` | `pnpm turbo run test:integration --filter=@berrydisco/api --filter=@berrydisco/worker`, `services: postgres:16` with a healthcheck, migrations applied from `packages/db/migrations` | pnpm store, `.turbo` | Blocking |
| `contract` | PR touching `packages/contracts/**`, `docs/api/**`, `apps/desktop/**`, `apps/mobile/**` | `redocly lint`, `oasdiff breaking` against the last released spec, regenerate TS + Dart clients and `git diff --exit-code` | `.turbo` | Blocking |
| `build-api-image` | push to `main`, tag `v*` | `docker/build-push-action` with buildx, `linux/amd64,linux/arm64`, `--sbom=true --provenance=mode=max`, Trivy | buildx `type=gha` | Blocking; pushes only on tag |
| `flutter` | PR touching `apps/mobile/**`, tag | `flutter analyze`, `flutter test`, golden tests on a pinned Flutter version | `~/.pub-cache`, Gradle | Blocking |
| `electron` | PR, `main`, tag (step inside `verify`) | `pnpm --filter @berrydisco/desktop build` (electron-vite); packaging with `electron-builder --dir` happens in `desktop-e2e`, AppImage/NSIS in `release` | pnpm store, Electron binary | Blocking |
| `desktop-e2e` | PR, `main`, tag (not path-filtered: a skipped required check never resolves, §6) | `xvfb-run -a pnpm test:e2e:desktop`: `electron-builder --dir`, then the six §7.3 journeys against the packaged binary with a real API, worker and `postgres:16` service (the suite creates `berrydisco_e2e` itself); Playwright report, traces and API/worker logs uploaded on failure | pnpm store, Electron binary | Blocking |
| `e2e` | nightly cron, manual dispatch | `docker compose up` with the `sha-` image, seed 20 fixture tracks, curl matrix: health, ready, login, upload→import→stream, `Range` and `416` cases; `restic` backup+restore smoke | Docker layer cache | Advisory — failure opens an issue |
| `release` | tag `v*` | image publish + cosign, `electron-builder --publish always`, `flutter build appbundle` → Play internal | inherits | Blocking |

Integration tests use the GitHub-provided `postgres` service container, not testcontainers: the
service is available at `localhost:5432` before the job runs, and there is no Docker-in-Docker
layer to debug. Tests connect via `DATABASE_URL=postgres://postgres:postgres@localhost:5432/berrydisco_test`
and each file gets its own schema, created and dropped in `beforeAll`. The desktop E2E job reuses
the same service and points the suite at `berrydisco_e2e` (`E2E_DATABASE_URL`), which it drops and
recreates per run; it sets `E2E_ELECTRON_NO_SANDBOX=1` because the hosted runner cannot install
Chromium's setuid sandbox helper.

## 5. Turborepo caching and filters

```bash
# everything that changed since main, plus every package that depends on it
pnpm turbo run lint --filter=...[origin/main]

# one package and its workspace dependencies
pnpm turbo run typecheck --filter=@berrydisco/api

# a package's dependents only (what a contract change invalidates)
pnpm turbo run test --filter='...@berrydisco/contracts'

# whole repo, as the pre-push hook does
pnpm turbo run lint typecheck test --filter='...[HEAD^]'
```

`...[origin/main]` is the CI default: without it every PR pays for the full graph. It requires
`actions/checkout` with `fetch-depth: 0`, otherwise `origin/main` does not exist in the clone and
the filter silently falls back to "everything". Locally, `git fetch origin main` first. Turborepo
caches on content hashes of inputs, so a docs-only change to a package's `README.md` does not
invalidate its `test` task.

Cache layers: `.turbo` restored via `actions/cache` keyed on `hashFiles('pnpm-lock.yaml')` and the
task name. Remote caching (`TURBO_TOKEN`/`TURBO_TEAM`) is **not enabled** — [ADR-0001](../adr/0001-monorepo-and-toolchain.md)
sets "enable remote cache only if CI exceeds ~10 minutes" as the trigger. Set
`TURBO_TELEMETRY_DISABLED=1` and `DO_NOT_TRACK=1` in every job: the CI logs are not a telemetry
channel.

## 6. Required checks and the docs-only path

Branch protection on `main` requires: `docs`, `lint`, `typecheck`, `unit`, `integration`,
`contract`. Direct pushes are disabled, including for the maintainer; the point is that the
`release` job only ever tags a commit that passed.

`flutter` and `electron` are required through a **guard job**, not by path filter, because a
workflow skipped by `paths-ignore` leaves its check "expected" forever. The pattern:

```yaml
jobs:
  changes:
    runs-on: ubuntu-latest
    outputs: { mobile: "${{ steps.f.outputs.mobile }}" }
    steps:
      - uses: actions/checkout@v4
      - uses: dorny/paths-filter@v3
        id: f
        with:
          filters: |
            mobile: ['apps/mobile/**', 'packages/contracts/**', 'packages/design-tokens/**']
  flutter:
    needs: changes
    if: needs.changes.outputs.mobile == 'true'
    # ...
```

A job skipped by `if:` reports "skipped", which satisfies a required check. A workflow not
triggered at all does not. So heavy workflows run on every PR, and their expensive jobs are gated
by `if:`. The docs-only fast path is the same mechanism: a PR touching only `docs/**` or `*.md`
runs `docs` (blocking) and every other job resolves to skipped in under a minute.

## 7. Image publishing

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

```bash
cd apps/desktop
pnpm exec electron-builder --publish always   # GH_TOKEN in env; targets from electron-builder.yml
```

Artifacts: Windows NSIS x64, macOS universal DMG + zip, Linux AppImage x64. The publish target is
`provider: github`, release type `draft` — electron-builder uploads assets and `latest.yml` /
`latest-mac.yml`, and the maintainer publishes the draft after reading the diff. `electron-updater`
reads those YAML files from the release; renaming an asset breaks the feed silently (clients just
never see the update), so asset names are treated as API.

Auto-update: `autoDownload: true`, `autoInstallOnAppQuit: true`, checks on launch and every 6 h,
`allowPrerelease` true only for builds tagged `-rc.`. The first public release is gated on the
rollback story below being true, not on the updater working.

**Timing (authoritative: [`../product/ROADMAP.md`](../product/ROADMAP.md)).** Auto-update ships in
**M3**, not at `1.0.0`: M2 produces the release feed and exercises it in CI, but the desktop build
sets `BERRY_AUTOUPDATE=0` and offers a manual "check for updates" link to the release page. A
silent self-replacing client is not acceptable before the rollback story below has been executed
once on a real install.

Code signing status:

| Platform | M2 | Later |
| --- | --- | --- |
| Windows | Unsigned; users see SmartScreen "unrecognised app" | EV/OV certificate via `CSC_LINK` + `CSC_KEY_PASSWORD` |
| macOS | Unsigned **and unnotarized** — arm64 builds refuse to launch without a manual quarantine removal | Developer ID + `notarize` with `APPLE_ID`, `APPLE_APP_SPECIFIC_PASSWORD`, `APPLE_TEAM_ID` |
| Linux | Unsigned AppImage (normal) | unchanged |

macOS signing is deferred until a Developer ID exists (no date); the deferral is recorded in
[`../product/PRODUCT_SPEC.md`](../product/PRODUCT_SPEC.md) §6.1.

Because unsigned macOS arm64 binaries do not start, **M2 ships Linux and Windows first**; the macOS
artifact is published but labelled "requires manual approval" in the release notes. Signing and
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
flutter build appbundle --release --build-name=1.0.0 --build-number=10000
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
| `GITHUB_TOKEN` | every workflow (GHCR push, release assets) | Automatic, per run |
| `ANDROID_KEYSTORE_BASE64` | `release` (Android) | Not rotatable. Losing it means a new app listing; Play *may* grant a key upgrade, do not rely on it |
| `ANDROID_KEYSTORE_PASSWORD` | `release` | Change only with a keystore re-export; old AABs must stay installable |
| `ANDROID_KEY_PASSWORD` | `release` | Same |
| `PLAY_SERVICE_ACCOUNT_JSON` | `release` | GCP IAM key: rotate every 90 days, revoke then create, never overlap two live keys |
| `TURBO_TOKEN` / `TURBO_TEAM` | all JS jobs, only once remote cache is enabled | Rotate in the Vercel dashboard; both must change together |
| `COSIGN_*` | `release` | Keyless: nothing to rotate. A pinned key would need an offline ceremony — not planned |
| `RESTIC_PASSWORD` | operator only, never CI | `restic key add` then `restic key remove`; a lost password means an unreadable backup |

`POSTGRES_PASSWORD`, `JWT_SECRET` and `ADMIN_PASSWORD` are runtime secrets, not CI secrets: they
live in `deploy/.env` on the host (mode `0600`) and are rotated per [`RUNBOOK.md`](RUNBOOK.md).
They must never appear in a workflow file, a log, or an issue.

## 11. Release checklist

- [ ] `main` is green and every required check passed on the exact commit being tagged
- [ ] `CHANGELOG.md` Unreleased section rewritten in user language and dated
- [ ] Version bumped in `package.json` (root), `apps/desktop/package.json`, `apps/mobile/pubspec.yaml`
- [ ] `flutter build appbundle` `versionCode` matches `major*10000+minor*100+patch`
- [ ] Contract diff reviewed: `oasdiff` reports no breaking change, or the major bump is intentional
- [ ] Generated clients committed (CI drift check passes locally: `pnpm turbo run generate && git diff --exit-code`)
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
