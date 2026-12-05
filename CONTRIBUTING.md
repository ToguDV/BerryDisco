# Contributing

BerryDisco is a single-maintainer project. This file describes the loop that keeps it
maintainable: small PRs, one source of truth per concern, and no merged change that leaves the
docs behind.

Read [`AGENTS.md`](AGENTS.md) first — it contains the non-negotiables and the "change X, update Y"
table. This file is the practical workflow.

## Prerequisites

| Tool | Version | Why |
| --- | --- | --- |
| Node | 22 LTS (`.nvmrc` pins it) | api, worker, desktop, tooling |
| pnpm | 11+ | workspace install (`packageManager` field pins it) |
| Docker + Compose v2 | current | Postgres for integration tests; local server |
| Flutter | 3.3x stable + Android SDK 35 | `apps/mobile` only |
| Git | 2.40+ | worktrees, `--filter` workflows |

Flutter is **not** a pnpm workspace member. `pnpm verify` shells out to `flutter analyze` and
`flutter test` when the SDK is present, and skips them with a warning when it is not.

## First setup

```bash
git clone <repo> && cd BerryDisco
pnpm install
cp .env.example .env          # fill POSTGRES_PASSWORD, JWT_SECRET, ADMIN_*
pnpm db:up                    # postgres only, for tests and local dev
pnpm db:migrate
pnpm dev                      # api + worker + desktop (turbo, parallel)
cd apps/mobile && flutter pub get && flutter run
```

## Daily commands

```bash
pnpm verify                   # the gate: everything below, in order
pnpm lint                     # eslint + prettier + dart analyze
pnpm typecheck                # tsc --noEmit across the graph
pnpm test:unit                # fast, no I/O
pnpm test:integration         # real Postgres + temp filesystem (needs docker)
pnpm test:contract            # openapi lint + schemathesis + generated-client drift
pnpm test:e2e                 # packaged Electron + Android emulator (slow, nightly too)
pnpm gen                      # regenerate openapi.yaml, TS types, Dart client, tokens.css/.g.dart
pnpm gen:check                # regenerate and fail on diff (what CI runs)
```

`pnpm test` without Docker runs unit tests and prints a clear notice that integration tests were
skipped. CI never skips them.

## Branches and commits

- Trunk-based: short-lived branches off `main`, squash-merged. `main` is always releasable.
- Branch names: `feat/upload-resume`, `fix/refresh-race`, `docs/api-pagination`, `chore/deps`.
- [Conventional Commits](https://www.conventionalcommits.org/): the squash commit message becomes
  the changelog entry.

```text
feat(api): resumable upload sessions with per-chunk idempotency
fix(desktop): keep upload progress across renderer reload
docs(adr): record Postgres-only state decision
```

Scopes: `api`, `worker`, `desktop`, `mobile`, `db`, `contracts`, `tokens`, `docs`, `design`,
`deploy`, `ci`.

## Pull request checklist

Copy into the PR description and answer honestly:

- [ ] Scope matches the linked milestone in [`docs/product/ROADMAP.md`](docs/product/ROADMAP.md); nothing extra
- [ ] If it introduces a hard-to-reverse decision: ADR added (`docs/adr/NNNN-…md`) and indexed
- [ ] `openapi.yaml` + generated clients regenerated and committed (if the API changed)
- [ ] `docs/api/API.md` updated (if behaviour changed in a way a schema cannot express)
- [ ] `tokens.json` + generated CSS/Dart regenerated and committed (if visuals changed)
- [ ] `docs/ARCHITECTURE.md` §6/§7 updated (if the data model or routes changed)
- [ ] Tests: the failing test that motivated the change, plus the new acceptance test
- [ ] No secrets, no real tokens, no copyrighted audio in fixtures
- [ ] `CHANGELOG.md` "Unreleased" section updated for user-visible changes
- [ ] `pnpm verify` passes locally
- [ ] Screenshots or a short recording for UI changes (desktop and Android, both themes' states)

## Definition of done (per change)

1. Behaviour is demonstrable end to end, not "the layer compiles".
2. The docs that describe it are true (see AGENTS.md §3).
3. A test fails without the change and passes with it.
4. No gate was weakened: no skipped test, no loosened assertion, no disabled lint rule without a
   written justification and an issue.
5. Error paths handled: offline, 401, 404, 413, 416, unsupported codec, disk full, duplicate.
6. Accessibility: keyboard reachable (desktop), 48dp targets (Android), focus visible, no
   colour-only status.

## Reviewing (including self-review)

- Read the diff **against the contract**: does any field, status code, or token value change
  without its generated artefact and documentation? That is the defect to catch first.
- Prefer a smaller PR. If review takes more than ~30 minutes, ask for a split.
- Do not approve "temporary" code paths that bypass auth, path resolution, or size limits.

## Releases

See [`docs/ops/CI_CD.md`](docs/ops/CI_CD.md). Summary: `0.x` snapshots until M2 exit, `1.0.0` at
M2 exit; tags `vX.Y.Z`; server image to GHCR multi-arch; desktop via electron-builder +
electron-updater; Android to Play internal → closed → production tracks with staged rollout.

## Reporting bugs

Include: client + version, server version (`GET /api/v1/server/info`), the `X-Request-Id` of a
failing request if available, and the log bundle exported from the client (Settings → Export
logs). Please do not paste tokens, passwords, or full filesystem paths.
