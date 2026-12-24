# Documentation

This directory is the project's memory. It is written **before** the code, and it is expected to
stay true after it. If you find a statement here that the code contradicts, that is a bug in one
of them — open a PR that fixes whichever is wrong.

## Index

| File | Answers | Audience | Status |
| --- | --- | --- | --- |
| [`ARCHITECTURE.md`](ARCHITECTURE.md) | What are the parts, how do they talk, what are the flows, what does the data look like? | everyone | Accepted |
| [`adr/`](adr/README.md) | Why is it built this way, and what was rejected? | everyone | 27 accepted, 3 superseded |
| [`SECURITY.md`](SECURITY.md) | What are we defending, from whom, and how is it hardened? | maintainer, operator | Accepted |
| [`GLOSSARY.md`](GLOSSARY.md) | What does "collection" mean here, as opposed to "playlist"? | everyone | Living |
| [`product/PRODUCT_SPEC.md`](product/PRODUCT_SPEC.md) | Who is it for, what is the MVP, what is explicitly out? | product, maintainer | Accepted |
| [`product/ROADMAP.md`](product/ROADMAP.md) | What ships when, and what is the exit criterion? | everyone | Living |
| [`api/API.md`](api/API.md) | How do I call the API: auth, errors, pagination, uploads, streaming? | client devs, integrators | Accepted |
| [`api/openapi.yaml`](api/openapi.yaml) | What exactly is the contract? | generated clients, integrators | Hand-maintained source |
| [`qa/TESTING.md`](qa/TESTING.md) | What is tested at which layer, and what must never regress? | maintainer | Accepted |
| [`qa/AUDIT_2026_12_20.md`](qa/AUDIT_2026_12_20.md) | What did the 2026-12-20 persistence, documentation and architecture audit find, what was refuted, and which guard holds each fix? | maintainer | Accepted |
| [`ops/DEPLOYMENT.md`](ops/DEPLOYMENT.md) | How does a human install, upgrade, back up and move this? | operator | Accepted |
| [`ops/CI_CD.md`](ops/CI_CD.md) | What runs on a PR, how do releases work? | maintainer | Accepted |
| [`ops/OBSERVABILITY.md`](ops/OBSERVABILITY.md) | How do I find out why it is slow or broken? | maintainer, operator | Accepted |
| [`ops/RUNBOOK.md`](ops/RUNBOOK.md) | It is 2 a.m. and login is broken — what do I type? | operator | Living |

Outside this directory:

- [`../design/DESIGN.md`](../design/DESIGN.md) — UX principles, flows, screen inventory, states.
- [`../design/DESIGN_SYSTEM.md`](../design/DESIGN_SYSTEM.md) — component and token specifications.
- [`../design/tokens.json`](../design/tokens.json) — normative visual values.
- [`../design/mockup.html`](../design/mockup.html) — Afterglow interactive prototype (self-contained, offline, no build step; the proposal artifact is [`../design/redesign-v2.html`](../design/redesign-v2.html)).
- [`../AGENTS.md`](../AGENTS.md) — rules for agents and humans; non-negotiables.
- [`../CONTRIBUTING.md`](../CONTRIBUTING.md) — setup, workflow, PR checklist.
- [`../SECURITY.md`](../SECURITY.md) — the reporting policy GitHub shows in the Security tab; the
  threat model itself is [`SECURITY.md`](SECURITY.md) in this directory.
- [`../CODE_OF_CONDUCT.md`](../CODE_OF_CONDUCT.md) — Contributor Covenant 2.1.
- [`../LICENSE`](../LICENSE) — AGPL-3.0-only; the decision is [ADR-0013](adr/0013-license.md).

## Reading paths

- **Product / "what are we building"**: README → `product/PRODUCT_SPEC.md` → `product/ROADMAP.md` → `design/DESIGN.md` → `design/mockup.html` (Afterglow prototype).
- **Engineering onboarding**: `ARCHITECTURE.md` → `adr/` (in order) → `api/API.md` → `qa/TESTING.md` → `SECURITY.md`.
- **Running it**: `ops/DEPLOYMENT.md` → `.env.example` → `ops/OBSERVABILITY.md`; keep `ops/RUNBOOK.md` open when it breaks.
- **Client implementer**: `api/API.md` → `api/openapi.yaml` → `design/DESIGN_SYSTEM.md` → `adr/0007`, `adr/0008`, `adr/0009`.
- **Reviewer of a PR**: `AGENTS.md` §3 (change X, update Y) → the diff.

## Conventions

1. **Status line.** Every design/spec document starts with
   `> Status: Draft | Proposed | Accepted | Superseded (YYYY-MM-DD)` and links what superseded it.
2. **One source per fact.** The token values live in `tokens.json`; the wire contract lives in
   `openapi.yaml`; the milestone truth lives in `ROADMAP.md`. Everything else links.
3. **Tables over prose** for enumerable things (endpoints, error codes, milestones, risks).
4. **Mermaid** for anything with more than three boxes or a sequence. All diagrams must be
   text-based so they review in a diff.
5. **Numbers carry units and a basis.** "p95 < 150 ms at 2k tracks on a Pi 5" is a requirement;
   "fast" is not.
6. **Decisions get ADRs.** If a document needs to justify a hard-to-reverse choice, it links to
   the ADR instead of arguing in place.
7. **No secrets, no real personal data, no copyrighted audio.** Examples use `example.com`,
   fictional albums, and generated artwork.
8. **Filename style.** `SCREAMING_SNAKE.md` for standalone specs and runbooks;
   `kebab-case.md` for ADRs (numbered, never renumbered); `lower_snake.md` for generated API docs
   if the tooling requires it.

## Keeping docs honest

| Trigger | Documents that must change in the same PR |
| --- | --- |
| New/changed endpoint or field | `api/openapi.yaml`, `api/API.md`, `CHANGELOG.md`, `ARCHITECTURE.md` §7 |
| Schema/migration | `ARCHITECTURE.md` §6, `packages/db`, affected schemas, `ops/DEPLOYMENT.md` if it changes upgrade |
| Auth, permissions, rate limits | `adr/0004`, `SECURITY.md`, `qa/TESTING.md` §4 |
| Visual value or component | `design/tokens.json` (+ generated), `design/DESIGN_SYSTEM.md` |
| Screen, flow, state | `design/DESIGN.md`, `design/mockup.html` (Afterglow prototype) |
| Milestone scope | `product/ROADMAP.md`, `product/PRODUCT_SPEC.md` scope table |
| Env var, port, volume, compose | `.env.example`, `ops/DEPLOYMENT.md`, `ARCHITECTURE.md` §3 |
| New hard-to-reverse decision | new `adr/NNNN-*.md`, `adr/README.md` index, `ARCHITECTURE.md` §13 |

## Adding a document

Ask first whether the fact already lives somewhere. New standalone specs are warranted for a
new *domain* (e.g. "lyrics support"), not for a new *view* of an existing one. If you add one:

1. Create it with a status line and a one-paragraph purpose.
2. Add it to the index table above.
3. Link it from the most relevant existing document (an orphan doc is a dead doc).
4. Keep it under ~400 lines; split by audience when it grows past that.

`scripts/check-docs.mjs` (M1) verifies internal links, the presence of the status line, and that
every ADR is referenced from `adr/README.md` and `ARCHITECTURE.md` §13.
