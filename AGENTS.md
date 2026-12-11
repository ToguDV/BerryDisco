# AGENTS.md

Instructions for AI coding agents **and** humans working in this repository. It exists because
this is a documentation-first monorepo with two clients: most mistakes here are not syntax
errors, they are **contract contradictions**.

## 1. Read before you write

| Order | File | Why |
| --- | --- | --- |
| 1 | [`docs/product/PRODUCT_SPEC.md`](docs/product/PRODUCT_SPEC.md) | What is in scope. Prevents building a feature nobody asked for. |
| 2 | [`docs/ARCHITECTURE.md`](docs/ARCHITECTURE.md) | System shape, data model, flows. The map. |
| 3 | [`docs/adr/`](docs/adr/README.md) | Why the map looks like this. Do not re-litigate an Accepted ADR in code review. |
| 4 | [`docs/api/openapi.yaml`](docs/api/openapi.yaml) + [`API.md`](docs/api/API.md) | The contract. Clients are generated from it. |
| 5 | [`design/DESIGN_SYSTEM.md`](design/DESIGN_SYSTEM.md) + [`tokens.json`](design/tokens.json) | Every visual value. |

If a task requires you to skip step 3, the task is probably mis-stated: ask.

## 2. Non-negotiables

1. **Single user.** Do not add `userId` to request bodies, invite flows, sharing, roles, or orgs.
   The `users` table has exactly one row by design.
2. **The server is authoritative.** Clients never invent library entities; the local cache is
   keyed by server ids and drops entries the server no longer returns
   ([ADR-0007](docs/adr/0007-client-state-and-offline.md)).
3. **The API is the contract, and the document is the source.** `docs/api/openapi.yaml` is
   hand-maintained: a route, field or status-code change starts there, not in TypeScript.
   `packages/contracts/src/generated/openapi.d.ts`, `apps/mobile/src/api/schema.g.ts` and
   `apps/desktop/src/main/api-paths.g.ts` (the desktop's route table) are generated from it
   (`pnpm contract:types`) and committed; request bodies are validated by
   hand-written Zod schemas in `packages/contracts/src/index.ts`; `pnpm contract:check` proves the
   document resolves and that the committed types are current, and
   `apps/api/test/integration/contract.test.ts` proves the route table matches the document in
   both directions
   ([ADR-0014](docs/adr/0014-contract-source.md), which supersedes the Zod → OpenAPI direction of
   [ADR-0008](docs/adr/0008-contract-first-api.md)). Adding one half without the other fails CI.
4. **No raw visual values.** Colours, spacing, radii, durations come from tokens
   ([ADR-0009](docs/adr/0009-design-token-pipeline.md)). `tokens.json` is the only place a hex
   code lives.
5. **Restraint is a requirement, not a taste.** No gradients, glows, shimmer or decorative blur;
   no helper text, subtitles or explainer paragraphs inside the interface. If an element needs a
   sentence to be understood, redesign or remove it. Full rules: `design/DESIGN.md` §1.1 (R1–R5)
   and the copy budget in §7. A PR that adds either is rejected with a link to that section.
6. **The filesystem is the payload, Postgres is the index.** Never store audio in the database;
   never move a user's existing files unless the user explicitly ran "organise library"
   ([ADR-0005](docs/adr/0005-audio-storage-and-streaming.md)).
7. **Nothing stateful outside Postgres.** No Redis, no S3, no external queue
   ([ADR-0003](docs/adr/0003-postgres-only-state.md)). Proposing one requires a new ADR.
8. **Secrets never enter the repo or the logs.** No real credentials in fixtures, docs, or tests.
   `JWT_SECRET` must be ≥32 bytes and the server refuses to boot with the example value.
9. **Generated files are not edited.** `dist/`, `**/generated/**` (including
   `packages/contracts/src/generated/openapi.d.ts`), `apps/mobile/src/api/schema.g.ts`,
   `apps/desktop/src/main/api-paths.g.ts`, `apps/mobile/src/design/tokens.g.ts`, `tokens.css`.
   Change the source and regenerate.
   `docs/api/openapi.yaml` is not generated — do not "regenerate" it or replace it with codegen
   output (§2.3).

## 3. When you change X, update Y

| You change | You must also update |
| --- | --- |
| A table or column | `packages/db` schema, a migration, `docs/ARCHITECTURE.md` §6, and the affected OpenAPI schemas |
| A route, field, status code | `docs/api/openapi.yaml` first, then the Zod request schema in `packages/contracts/src/index.ts`; `pnpm contract:types` to regenerate `openapi.d.ts`, `apps/mobile/src/api/schema.g.ts` and `apps/desktop/src/main/api-paths.g.ts`; `docs/api/API.md`; `CHANGELOG.md` |
| Auth, tokens, rate limits | `docs/adr/0004`, `docs/SECURITY.md`, the security test list in `docs/qa/TESTING.md` |
| A colour, type size, spacing, component state | `design/tokens.json`, regenerate CSS/TypeScript, `design/DESIGN_SYSTEM.md` |
| A screen, flow, or empty/error state | `design/DESIGN.md`, the screen inventory table, and `design/mockup.html` if it is a signature screen |
| A milestone's scope | `docs/product/ROADMAP.md` + `PRODUCT_SPEC.md` scope table |
| A new dependency, runtime, or storage decision | A new ADR before the PR, plus the ADR index in `docs/ARCHITECTURE.md` §13 |
| Deploy topology, env var, port, volume | `docs/ops/DEPLOYMENT.md`, `.env.example`, compose file |

## 4. Workflow

```text
1. Read the ticket/instruction, then the five documents above.
2. If the task needs a decision not covered by an Accepted ADR: write the ADR (status Proposed),
   get a nod, then implement. Small reversible choices do not need one.
3. Implement the smallest vertical slice that is demonstrable end to end.
4. Add the test that would have caught the bug (or the feature's acceptance test).
5. Edit `docs/api/openapi.yaml` first for any contract change, then regenerate the artefacts
   (`pnpm contract:types`, `pnpm tokens`) and commit them with the source change.
6. Run `pnpm verify` (see CONTRIBUTING.md). Fix. Do not disable a gate.
7. Update the documents from §3 in the same commit.
```

Branch names: `feat/…`, `fix/…`, `docs/…`, `chore/…`, `refactor/…`.
Commits: Conventional Commits (`feat(api): resumable upload sessions`). One concern per commit.
`main` is PR-only: classic branch protection with `enforce_admins: true` refuses a direct push from
the owner too, so every change lands through a pull request (`docs/ops/CI_CD.md` §6).

## 5. Code conventions (once code exists)

- TypeScript: `strict`, no `any` in exported signatures, no `@ts-ignore` without a comment and
  an issue link. Validate at the boundary (Zod), trust inside.
- Fastify: routes are thin; SQL lives in `repositories/`; pure logic in `domain/`; no HTTP types
  in domain.
- SQL: explicit column lists, no `SELECT *`, every list endpoint has a deterministic sort and a
  matching index. Migrations are additive; destructive changes need a two-release plan.
- React: server state in TanStack Query, ephemeral UI state in Zustand, no `useEffect` for
  data fetching, no token in renderer storage.
- React Native: feature-first folders (`src/features/<name>/{data,domain,presentation}`), routes
  in `app/` (expo-router, one file per URL), TanStack Query for server state, Zustand for ephemeral
  state, no `useEffect` for fetching, tokens via `@/design/theme` only (never a literal — the
  `no-raw-values` test fails on one), and `expo-secure-store` for the refresh token.
- Naming: `snake_case` in Postgres, `camelCase` in JSON and TypeScript, `PascalCase` components,
  UTC everywhere, milliseconds as integers with an `Ms` suffix.

## 6. Writing documentation here

- English. Present tense. No marketing adjectives ("seamless", "powerful", "revolutionary").
- Every long document starts with a status line (`Status: Accepted (YYYY-MM-DD)`), and, if it
  describes intent rather than fact, says so.
- Prefer tables and mermaid for structure; prefer short paragraphs over bullet soup.
- Link, do not duplicate. If two documents state the same rule, one of them is drifting.
- Numbers carry units and a source: "p95 < 150 ms at 20k tracks", not "fast".
- Doc filenames: `SCREAMING_SNAKE.md` for standalone specs, `kebab-case.md` for ADRs.

## 7. Verification commands

```bash
pnpm verify            # docs:check → contract:check → contract:lint → typecheck → lint → test → contract:types + git diff → tokens + git diff
pnpm test:e2e          # alias for test:e2e:desktop: builds, then runs the sixteen Playwright journeys; no visible window (ADR-0020)
pnpm docs:check        # broken relative links, missing anchors, ADR index, status lines
```

What `verify` is, exactly (`package.json` → `scripts.verify`, the same chain CI runs in its
`verify` job):

| Step | Command | Covers |
| --- | --- | --- |
| 1 | `pnpm docs:check` | Links, anchors, ADR index, status lines |
| 2 | `pnpm contract:check` | The OpenAPI document resolves, every operation has an id and a row in `API.md`, committed types are current |
| 3 | `pnpm contract:lint` | Redocly lint (`redocly.yaml`) over `docs/api/openapi.yaml`: error-level violations fail the step; the one deliberate localhost-server warning stays visible |
| 4 | `pnpm typecheck` | `tsc --noEmit` over the workspace |
| 5 | `pnpm lint` | `eslint .` (no prettier in this repo) |
| 6 | `pnpm test` | `vitest run`: unit, integration and security (72 files, 595 cases on 2026-12-10, and growing) — so Postgres must be reachable (`TEST_DATABASE_URL`, default `postgres://berrydisco:test@localhost:55432/berrydisco_test`) |
| 7 | `pnpm contract:types` + `git diff --exit-code` | `packages/contracts/src/generated/openapi.d.ts`, `apps/mobile/src/api/schema.g.ts` and `apps/desktop/src/main/api-paths.g.ts` are current |
| 8 | `pnpm tokens` + `git diff --exit-code` | `apps/mobile/src/design/tokens.g.ts` and `packages/design-tokens/dist` are current |

Not covered by `verify`, and therefore run by hand when you touch that area: `pnpm --dir
apps/mobile typecheck`, `pnpm --dir apps/mobile test`, `pnpm --dir apps/mobile test:e2e:design` and
`pnpm --dir apps/mobile check:manifest` (after `expo prebuild`) in `apps/mobile`
([`docs/qa/TESTING.md`](docs/qa/TESTING.md) §8); `pnpm test:e2e:desktop` for the desktop journeys
(§7.3 there); `pnpm smoke:desktop` for the desktop packaging smoke and cold-start measurement
(§7.4 there — needs a display or `xvfb-run -a`, window forced hidden, deliberately outside
`verify`); and `pnpm test:db`, which starts the local Postgres container. Two more gates exist
that `verify` deliberately skips: `pnpm coverage` (`vitest run --coverage`, the same suite plus the
`coverage.thresholds` in `vitest.config.ts` — CI runs it in the `verify` job, adding ~11 s), and
`pnpm bench:load` (`scripts/load-test.ts`, which needs a running capped stack and writes nothing to
`verify`'s chain — see `docs/qa/LOAD_TEST.md`).

**`apps/mobile` is installed on its own.** It is a separate pnpm workspace with a hoisted
`node_modules` (ADR-0018); `pnpm install` at the repository root does not install it, and
`pnpm --dir apps/mobile install` does not touch the root lockfile. No emulator is used on this
host: behaviour is Jest (`jest-expo`), the visual check is Playwright against
`expo export --platform web` at 390 × 844, and the four Android reference frames are captured from
`design/mockup.html` by the same browser. The Android-only guarantees this host cannot verify
(the upload foreground service, the media notification, the ~3 minute background cut-off without a
media session and the expo-sqlite driver round-trip) are named in TESTING.md §8.4 — do not describe
them as tested.

Documentation-only changes still run `pnpm docs:check` (links and anchors). A broken link is a
failing test. Mermaid rendering and the rest of the planned docs job are **not**
implemented — see [`docs/ops/CI_CD.md`](docs/ops/CI_CD.md) §4. Redocly lint is implemented:
it runs as `pnpm contract:lint`, step 3 of the `verify` chain above.

## 8. Do not

- **Do not map a window on the display.** `pnpm test:e2e:visual`, `launchApp({ window: 'visible' })`
  and a packaged binary started without `BERRYDISCO_E2E_WINDOW=hidden` all open one. The seam in
  [ADR-0020](docs/adr/0020-e2e-without-visible-windows.md) is the only supported mode; `visible` is
  an escape hatch for a human debugging on their own display, never for an agent or an unattended
  run. An agent that needs a screenshot or a visual baseline records it **blocked**, with the reason
  that a compositing window is forbidden here, instead of opening one.
- Do not scaffold application code while a milestone is explicitly documentation-only (M0).
- Do not add a feature to the MVP by editing only the roadmap; the product spec, the API
  contract, and the design screen inventory must agree.
- Do not create a second source of truth for colours, types, or route shapes.
- Do not commit generated audio fixtures larger than 2 MB each, or any copyrighted music.
- Do not "fix" a failing test by loosening the assertion. Fix the behaviour or delete the test
  with a written reason.
