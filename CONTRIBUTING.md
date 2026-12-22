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
| Git | 2.40+ | worktrees, `--filter` workflows |

Every workspace member (`apps/api`, `apps/desktop`, `apps/worker`, `packages/*`) is installed by
the root `pnpm install`; there is one lockfile and `pnpm verify` covers the whole graph
([ADR-0023](docs/adr/0023-desktop-only-client.md)).

## First setup

```bash
git clone https://github.com/ToguDV/BerryDisco.git && cd BerryDisco
pnpm install
cp .env.example .env          # set DATABASE_URL to the localhost dev DB,
                              # JWT_SECRET, ADMIN_EMAIL, ADMIN_PASSWORD
pnpm dev:desktop              # DB + migrations + API + worker, then Electron + Vite
pnpm dev:stop                 # when you are done

# Granular, when you want the logs in your own terminals:
pnpm test:db                  # disposable Postgres on 127.0.0.1:55432
pnpm db:migrate
pnpm dev:api                  # terminal 1
pnpm dev:worker               # terminal 2
pnpm dev:desktop:renderer     # terminal 3 (Electron + Vite)
```

The `dev:desktop` script also signs you in. It exports `ADMIN_EMAIL`, `ADMIN_PASSWORD` and the API
address as dev-only defaults, so a cold start fills the connect and login forms and submits them
itself, landing in the library without any input
([desktop](apps/desktop/src/renderer/src/lib/dev-credentials.ts)). The client bundle reads them at
start, the values are gated on a dev build, and any missing value turns the feature off — comment
them out in `.env` (or run the client without the script) to walk the gate by hand. Never export
them when building a release.

The script also gives the dev client its own Electron profile: it exports
`BERRYDISCO_USER_DATA_DIR=/tmp/berrydisco-dev/userdata` (override with
`BERRYDISCO_DEV_STATE`), the same override the E2E suite uses
([ADR-0020](docs/adr/0020-e2e-without-visible-windows.md)). Without it the dev build and the
installed app share `~/.config/@berrydisco/desktop` — both resolve `app.getName()` to
`@berrydisco/desktop` — so a `pnpm dev:desktop` launch would inherit the release client's server
URL, refresh token and device id and sign in to that server instead of the local stack. The
dev profile and everything the script keeps under `/tmp/berrydisco-dev` is disposable: deleting it
costs one auto sign-in. `pnpm dev:desktop:renderer` without the script still uses the default
profile.

## Daily commands

```bash
pnpm verify                   # docs + contract (check + lint) + typecheck + lint + audit:test + test:security + tests
pnpm lint                     # eslint
pnpm typecheck                # tsc --noEmit across backend and desktop
pnpm test:unit                # fast tests; packages/db migration/snapshot suites still need Postgres
pnpm test:integration         # real Postgres + temp filesystem (needs Docker)
pnpm coverage                 # pnpm test + v8 coverage, then the floors in coverage.thresholds
pnpm contract:check           # OpenAPI references, API.md coverage, generated-type drift
pnpm audit:check              # weekly audit gate vs audit-exceptions.json (needs the registry; in .github/workflows/audit.yml)
pnpm contract:lint            # Redocly lint of docs/api/openapi.yaml (redocly.yaml)
pnpm contract:types           # regenerate packages/contracts/src/generated/openapi.d.ts
pnpm tokens                   # regenerate packages/design-tokens/dist from design/tokens.json
pnpm schema:snapshot          # regenerate packages/db/src/schema-snapshot.json from the migrated database (TEST_DATABASE_URL set)
pnpm build                    # bundle dist/{server,worker,cli}.js
pnpm build:desktop            # electron-vite production bundles
pnpm --filter @berrydisco/desktop package:linux
```

`pnpm test` needs Postgres on `TEST_DATABASE_URL` (default
`postgres://berrydisco:test@localhost:55432/berrydisco_test`); integration tests are not silently
skipped. `pnpm test:db` starts a disposable container there, or — when `pnpm dev:desktop` already
published a Postgres on 55432 (for example `berrydisco-dev-db`) — reuses that container and
creates the `berrydisco_test` database inside it if missing, so the two local paths do not fight
over the port.
`pnpm coverage` (`vitest run --coverage`) runs the same suite, needs the same Postgres, and gates
the floors in the `coverage.thresholds` block of [`vitest.config.ts`](vitest.config.ts): global
lines/branches/functions/statements, plus per-glob floors for the security-critical
`apps/api/src/domain/**` and the `Range`/`ETag` parser in `apps/api/src/routes/stream.ts`. It writes
`coverage/` (gitignored: `text`, `json-summary` and `lcov`) and adds about 1 s of instrumentation
to a 77 s run. The floors are measured values, not targets; raise them in the same commit as the
tests that earn it. `pnpm test:e2e` is `test:e2e:desktop`: it packages the Electron app and runs
the nineteen Playwright journeys, blocking in CI's `desktop-e2e` job. Locally it needs a display —
CI uses `xvfb-run`; a host without it can point `DISPLAY` at an Xvfb in a container. The journeys
run with the window forced hidden ([ADR-0020](docs/adr/0020-e2e-without-visible-windows.md)).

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

Scopes: `api`, `worker`, `desktop`, `db`, `contracts`, `tokens`, `docs`, `design`, `deploy`, `ci`.

## Pull request checklist

Copy into the PR description and answer honestly:

- [ ] Scope matches the linked milestone in [`docs/product/ROADMAP.md`](docs/product/ROADMAP.md); nothing extra
- [ ] If it introduces a hard-to-reverse decision: ADR added (`docs/adr/NNNN-…md`) and indexed
- [ ] `openapi.yaml` + `openapi.d.ts` + `apps/desktop/src/main/api-paths.g.ts` regenerated and committed (if the API changed)
- [ ] `docs/api/API.md` updated (if behaviour changed in a way a schema cannot express)
- [ ] `tokens.json` + `packages/design-tokens/dist` regenerated and committed (if visuals changed)
- [ ] `docs/ARCHITECTURE.md` §6/§7 updated (if the data model or routes changed)
- [ ] Tests: the failing test that motivated the change, plus the new acceptance test
- [ ] No secrets, no real tokens, no copyrighted audio in fixtures
- [ ] `CHANGELOG.md` "Unreleased" section updated for user-visible changes
- [ ] `pnpm verify` passes locally
- [ ] Screenshots or a short recording for UI changes (desktop, both themes' states)

## Definition of done (per change)

1. Behaviour is demonstrable end to end, not "the layer compiles".
2. The docs that describe it are true (see AGENTS.md §3).
3. A test fails without the change and passes with it.
4. No gate was weakened: no skipped test, no loosened assertion, no disabled lint rule without a
   written justification and an issue.
5. Error paths handled: offline, 401, 404, 413, 416, unsupported codec, disk full, duplicate.
6. Accessibility: keyboard reachable, focus visible, no colour-only status.

## Reviewing (including self-review)

- Read the diff **against the contract**: does any field, status code, or token value change
  without its generated artefact and documentation? That is the defect to catch first.
- Prefer a smaller PR. If review takes more than ~30 minutes, ask for a split.
- Do not approve "temporary" code paths that bypass auth, path resolution, or size limits.

## License of contributions

BerryDisco is licensed under **AGPL-3.0-only** ([`LICENSE`](LICENSE), [ADR-0013](docs/adr/0013-license.md)).
Inbound = outbound: by opening a pull request you agree that your contribution is licensed under
the same terms. There is no CLA and no copyright assignment, so keep the license header out of new
files — the single [`LICENSE`](LICENSE) file is authoritative.

Do not add a dependency under a license that cannot be combined with AGPL-3.0 (GPL-2.0-only,
SSPL, non-commercial, or "free for non-production"). If in doubt, open the PR without it and say so.

## Code of conduct

Participation is covered by [`CODE_OF_CONDUCT.md`](CODE_OF_CONDUCT.md) (Contributor Covenant 2.1).

## Releases

See [`docs/ops/CI_CD.md`](docs/ops/CI_CD.md). Summary: `0.x` snapshots until M2 exit, `1.0.0` at
M2 exit; tags `vX.Y.Z`; server image to GHCR multi-arch; the desktop client via electron-builder +
electron-updater, published as a Linux `.deb` and AppImage, a Windows `.exe` and a macOS `.dmg`,
all unsigned.

## Reporting bugs

Use the issue templates (`.github/ISSUE_TEMPLATE/`). Include: client + version, server version
(`GET /api/v1/server/info`), the `X-Request-Id` of a failing request if available, and the log
bundle exported from the client (Settings → Export logs). Please do not paste tokens, passwords,
or full filesystem paths.

**Security issues do not go in the issue tracker.** Follow [`SECURITY.md`](SECURITY.md) and open a
private GitHub security advisory instead.
