# 0008 — Contract-first API

- **Status:** Superseded by [0014](0014-contract-source.md) — the contract-first rule stands; the Zod → OpenAPI direction was reversed.
- **Date:** 2026-12-05
- **Affects:** `packages/contracts`, `apps/api`, `apps/desktop`, `apps/mobile`

## Context

Two clients, one backend, one maintainer. The most expensive class of bug in this shape of
project is not a crash — it is **contract drift**: the server renames `albumArtist` to
`album_artist`, the desktop client updates because it shares a type, the Flutter client silently
receives `null` and shows a blank artist. Nobody notices until a user does.

The Flutter client cannot share TypeScript types. It can, however, consume an OpenAPI document.
So the contract must be a real artefact, not prose.

## Options considered

| Option | Pros | Cons |
| --- | --- | --- |
| **A. Zod schemas → OpenAPI 3.1 → generated TS types + Dart client; contract tests in CI** | One source; runtime validation and static types agree by construction; Dart client generated, not hand-written; spec published for third parties | Generation step in the build; Zod → OpenAPI has occasional rough edges (`z.discriminatedUnion`, `z.transform`); generated Dart is verbose |
| B. Hand-written OpenAPI as the source, types generated from it | Spec is unambiguously the source; language-neutral | Writing OpenAPI YAML by hand for 30 operations is slow and error-prone; runtime validation needs a second schema set (drift between validation and docs) |
| C. tRPC | Superb DX for TypeScript | Flutter cannot consume it without a bespoke generator; couples the contract to the server's code layout |
| D. gRPC/protobuf | Strong typing, streaming, efficient | Awkward over browsers/Electron without a proxy; Flutter and Node support is fine but the tooling for music-file uploads and range streaming is worse; no human-readable contract |
| E. Hand-written clients against prose docs | No build step | Drift is guaranteed; every field rename is a two-client bug hunt |

## Decision

**Zod is the single schema language. Routes declare request/response schemas via
`fastify-type-provider-zod`; a build task emits `docs/api/openapi.yaml` (OpenAPI 3.1) from those
routes; `packages/contracts` generates TypeScript types for the desktop app and a `dio`-based
Dart client into `apps/mobile/lib/core/api/generated`.**

Rules:

- The committed `openapi.yaml` is generated but **reviewed like source**, and CI fails if it is
  stale relative to the routes (regenerate + `git diff --exit-code`).
- Generated code is never hand-edited; the generator output directory has a header comment and
  is excluded from lint/prettier.
- Behaviour that a schema cannot express (upload state machine, refresh rotation, Range
  semantics) is documented in `docs/api/API.md` and asserted by contract tests.
- Additive changes only within `/api/v1`; removal or rename is a `/api/v2` (see API.md §7).
- Clients feature-gate on `GET /server/info` → `capabilities[]`, never on a version string
  comparison.

## Consequences

**Positive**
- A field rename is a compile error in the desktop app and a regenerated Dart model in mobile —
  not a runtime `null`.
- The published OpenAPI document is also the integration surface for third-party clients and
  for CLI tooling (`curl` examples stay honest).
- Schemathesis/Prism can fuzz the API against its own contract, which catches "documented but
  not validated" endpoints.

**Negative / accepted costs**
- Zod → OpenAPI 3.1 conversion loses some expressiveness (e.g. `refine` predicates are not
  representable); the affected fields get explicit JSON Schema overrides plus a doc note.
- Generated Dart is not idiomatic; it is confined to `core/api/generated` and wrapped by
  feature repositories, so the ugly part stays at the edge.
- The generation step lengthens CI by ~30 s. Acceptable.

**Follow-up**
- `packages/contracts/src/openapi.ts` exposes the document; `scripts/generate-contracts.ts`
  writes YAML + clients atomically.
- CI jobs: `contract:lint` (Redocly), `contract:diff` (oasdiff, breaking change = fail on PRs
  targeting `main`), `contract:drift` (regenerate, assert no diff).
- Version the contract with the app: `apiVersion` in `/server/info` and `info.version` in the
  spec are the same value, injected from `package.json`.

## Revisit if

A second server implementation or a third-party client ecosystem appears (then the OpenAPI
document must become the hand-maintained source of truth, with Zod derived from it), or Zod →
OpenAPI blocks a schema we genuinely need (then a small `zod-to-json-schema` override layer,
not a switch to tRPC).
