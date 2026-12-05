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
3. **The API is the contract.** Every route is declared with a Zod schema; `openapi.yaml` is
   generated and committed, never hand-edited ([ADR-0008](docs/adr/0008-contract-first-api.md)).
   Adding a route without a schema fails CI.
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
9. **Generated files are not edited.** `dist/`, `openapi.yaml` (generated half),
   `**/generated/**`, `*.g.dart`, `tokens.css`. Change the source and regenerate.

## 3. When you change X, update Y

| You change | You must also update |
| --- | --- |
| A table or column | `packages/db` schema, a migration, `docs/ARCHITECTURE.md` §6, and the affected OpenAPI schemas |
| A route, field, status code | Zod schema → regenerate `openapi.yaml` + clients, `docs/api/API.md`, `CHANGELOG.md` |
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
5. Regenerate artefacts (contracts, tokens) and commit them with the source change.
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
pnpm verify            # lint + typecheck + unit + integration + contract + artefact diff
pnpm test:e2e          # desktop + android smoke (needs Docker / emulator)
node scripts/check-docs.mjs   # broken relative links + missing ADR references
```

Documentation-only changes still run `pnpm lint:docs` (markdown links, mermaid syntax, OpenAPI
lint). A broken link is a failing test.

## 8. Do not

- Do not scaffold application code while a milestone is explicitly documentation-only (M0).
- Do not add a feature to the MVP by editing only the roadmap; the product spec, the API
  contract, and the design screen inventory must agree.
- Do not create a second source of truth for colours, types, or route shapes.
- Do not commit generated audio fixtures larger than 2 MB each, or any copyrighted music.
- Do not "fix" a failing test by loosening the assertion. Fix the behaviour or delete the test
  with a written reason.
