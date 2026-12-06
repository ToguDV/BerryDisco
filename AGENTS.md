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
   `packages/contracts/src/generated/openapi.d.ts` is generated from it (`pnpm contract:types`) and
   committed; request bodies are validated by hand-written Zod schemas in
   `packages/contracts/src/index.ts`; `pnpm contract:check` proves the document resolves and that
   the committed types are current, and `apps/api/test/integration/contract.test.ts` proves the
   route table matches the document in both directions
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
   `packages/contracts/src/generated/openapi.d.ts`), `apps/mobile/lib/api/**`, `*.g.dart`,
   `tokens.css`. Change the source and regenerate. `docs/api/openapi.yaml` is not generated — do
   not "regenerate" it or replace it with codegen output (§2.3).

## 3. When you change X, update Y

| You change | You must also update |
| --- | --- |
| A table or column | `packages/db` schema, a migration, `docs/ARCHITECTURE.md` §6, and the affected OpenAPI schemas |
| A route, field, status code | `docs/api/openapi.yaml` first, then the Zod request schema in `packages/contracts/src/index.ts`; `pnpm contract:types` to regenerate `openapi.d.ts`; `dart run swagger_parser` in `apps/mobile` for `lib/api/**`; `docs/api/API.md`; `CHANGELOG.md` |
| Auth, tokens, rate limits | `docs/adr/0004`, `docs/SECURITY.md`, the security test list in `docs/qa/TESTING.md` |
| A colour, type size, spacing, component state | `design/tokens.json`, regenerate CSS/Dart, `design/DESIGN_SYSTEM.md` |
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
   (`pnpm contract:types`, the Dart client, `pnpm tokens`) and commit them with the source change.
6. Run `pnpm verify` (see CONTRIBUTING.md). Fix. Do not disable a gate.
7. Update the documents from §3 in the same commit.
```

Branch names: `feat/…`, `fix/…`, `docs/…`, `chore/…`, `refactor/…`.
Commits: Conventional Commits (`feat(api): resumable upload sessions`). One concern per commit.

## 5. Code conventions (once code exists)

- TypeScript: `strict`, no `any` in exported signatures, no `@ts-ignore` without a comment and
  an issue link. Validate at the boundary (Zod), trust inside.
- Fastify: routes are thin; SQL lives in `repositories/`; pure logic in `domain/`; no HTTP types
  in domain.
- SQL: explicit column lists, no `SELECT *`, every list endpoint has a deterministic sort and a
  matching index. Migrations are additive; destructive changes need a two-release plan.
- React: server state in TanStack Query, ephemeral UI state in Zustand, no `useEffect` for
  data fetching, no token in renderer storage.
- Flutter: feature-first folders (`features/<name>/{data,domain,presentation}`), `const`
  constructors, no `BuildContext` across async gaps without a `mounted` check, tokens via
  `Theme.of(context).extension<BerryTokens>()`.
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
pnpm verify            # docs:check → contract:check → typecheck → lint → test → contract:types + git diff → tokens + git diff
pnpm test:e2e          # alias for test:e2e:desktop: builds the desktop app, runs the six Playwright journeys
pnpm docs:check        # broken relative links, missing anchors, ADR index, status lines
```

What `verify` is, exactly (`package.json` → `scripts.verify`, the same chain CI runs in its
`verify` job):

| Step | Command | Covers |
| --- | --- | --- |
| 1 | `pnpm docs:check` | Links, anchors, ADR index, status lines |
| 2 | `pnpm contract:check` | The OpenAPI document resolves, every operation has an id and a row in `API.md`, committed types are current |
| 3 | `pnpm typecheck` | `tsc --noEmit` over the workspace |
| 4 | `pnpm lint` | `eslint .` (no prettier in this repo) |
| 5 | `pnpm test` | `vitest run`: unit, integration and security (12 files, 84 cases on 2026-12-05, and growing) — so Postgres must be reachable (`TEST_DATABASE_URL`, default `postgres://berrydisco:test@localhost:55432/berrydisco_test`) |
| 6 | `pnpm contract:types` + `git diff --exit-code` | `packages/contracts/src/generated/openapi.d.ts` is current |
| 7 | `pnpm tokens` + `git diff --exit-code` | `apps/mobile/lib/design/tokens.g.dart` and `packages/design-tokens/dist` are current |

Not covered by `verify`, and therefore run by hand when you touch that area: `flutter analyze`,
`flutter test`, `dart run swagger_parser` and `bash scripts/check-mobile-format.sh` in
`apps/mobile` ([`docs/qa/TESTING.md`](docs/qa/TESTING.md) §8); `pnpm test:e2e:desktop` for the
desktop journeys (§7.3 there); and `pnpm test:db`, which starts the local Postgres container.

**The Flutter and Dart SDKs are installed on this host and are not on `PATH`.**
`/home/togu/.local/flutter/bin/flutter` (Flutter 3.50.2, Dart 3.14.2) is the real toolchain; a
bare `which flutter` returning nothing is a `PATH` artefact, not a missing SDK, and concluding
otherwise is how code gets hand-written that a generator should have produced. Everything mobile
tests as `flutter test` on `flutter_tester`, with no emulator and no Android SDK: see §8, including
the RAM budget (`--concurrency=1`) before you start a suite.

Documentation-only changes still run `pnpm docs:check` (links and anchors). A broken link is a
failing test. Mermaid rendering, `redocly lint` and the rest of the planned docs job are **not**
implemented — see [`docs/ops/CI_CD.md`](docs/ops/CI_CD.md) §4.

## 8. Do not

- Do not scaffold application code while a milestone is explicitly documentation-only (M0).
- Do not add a feature to the MVP by editing only the roadmap; the product spec, the API
  contract, and the design screen inventory must agree.
- Do not create a second source of truth for colours, types, or route shapes.
- Do not commit generated audio fixtures larger than 2 MB each, or any copyrighted music.
- Do not "fix" a failing test by loosening the assertion. Fix the behaviour or delete the test
  with a written reason.
