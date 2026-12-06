# 0014 — Contract source: the OpenAPI document, with generated types

- **Status:** Accepted (2026-12-05)
- **Date:** 2026-12-05
- **Supersedes:** [0008](0008-contract-first-api.md) (direction only; the contract-first rule stands)
- **Affects:** `packages/contracts`, `apps/api`, `apps/desktop`, `apps/mobile`, CI

## Context

[ADR-0008](0008-contract-first-api.md) selected Zod as the schema language and planned to
generate `docs/api/openapi.yaml` from the routes. During M0 the owner hand-wrote a complete
4,508-line OpenAPI document with per-field descriptions, examples, headers and response
references. That document passed the M0 linter and was reviewed as a product artefact, not as
codegen exhaust.

During M1 it became clear that regenerating it from Zod would either lose those annotations or
require copying them into `.openapi()` calls, where they are harder to review and easy to
desynchronise. The routes also need runtime validation that is stricter than OpenAPI can express
(closed rule vocabularies, checksum consistency, upload state transitions). Meanwhile the two
clients still need one language-neutral artefact.

## Options considered

| Option | Pros | Cons |
| --- | --- | --- |
| A. Zod → OpenAPI 3.1 (ADR-0008) | One source; runtime and documentation agree by construction | Rewrites the reviewed M0 document; either drops descriptions/examples or duplicates them; the conversion layer becomes the review surface |
| **B. OpenAPI document as source; generated TS types; Zod request validators checked against it** | Keeps the reviewed, annotated contract; clients consume the same document; response types cannot drift | Request Zod schemas are a small second artefact, guarded by a check; a route change starts in the document, not in code |
| C. Hand-written clients against prose | No build step | Drift is guaranteed; rejected in ADR-0008 and still rejected |

## Decision

**`docs/api/openapi.yaml` remains the source of truth for v1.** `pnpm contract:types` generates
TypeScript types and `packages/contracts` re-exports them. Request bodies are validated with Zod
schemas in `packages/contracts/src/index.ts`; `pnpm contract:check` verifies that the document
resolves, that every operation has an id, that every documented operation appears in
`docs/api/API.md`, and that the committed generated types are current. Integration tests assert
that the Fastify route table contains exactly the documented operations.

We accept one small duplicate (request Zod schemas) in exchange for keeping a contract that a
human can review without reading TypeScript and that produces the same Dart/TS clients.

## Consequences

**Positive**
- The API document stays the artefact clients and third parties read; it is not regenerated noise.
- Generated response types make a field rename a compile error in the desktop client.
- Runtime validation can be stricter than OpenAPI without weakening the published contract.

**Negative / accepted costs**
- Adding or changing a route requires editing the document first, then the Zod request schema;
  the check catches a forgotten half.
- `openapi.yaml` is hand-maintained, so its annotations can still be wrong. Tests assert behaviour;
  Schemathesis/Prism fuzzing remains a CI follow-up.

**Follow-up work**
- Generate a Dart client from the document into `apps/mobile/lib/api` (landed in M2 under
  [ADR-0016](0016-dart-client-generation.md); the earlier path in this section was a placeholder).
- Add a breaking-change diff (`oasdiff`) on pull requests that touch the document.
- Add Schemathesis fuzzing once the server has a stable fixture database.

## Revisit if

A second server implementation appears, or the OpenAPI document starts drifting from behaviour
faster than the request-schema check can catch. In that case ADR-0008's direction (Zod → OpenAPI)
becomes preferable again, with a migration plan for the annotations.
