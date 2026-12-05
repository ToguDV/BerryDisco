# Changelog

All notable changes to this project are documented here.
Format: [Keep a Changelog](https://keepachangelog.com/en/1.1.0/). Versioning:
[Semantic Versioning](https://semver.org/spec/v2.0.0.html), with `0.x` versions treated as
unstable snapshots until the M2 exit criteria in [`docs/product/ROADMAP.md`](docs/product/ROADMAP.md)
are met (first `1.0.0`).

## [Unreleased]

### Added

- **Documentation foundation (M0):**
  - `docs/ARCHITECTURE.md` — system context, container view, monorepo layout, data model,
    upload/streaming flows, cross-cutting concerns, risks.
  - 14 Architecture Decision Records (`docs/adr/`) covering toolchain, backend runtime, storage,
    auth, streaming, metadata/classification, client state, contract-first API, design tokens,
    testing, observability, recommendations, and the open license question.
  - `docs/product/PRODUCT_SPEC.md` and `docs/product/ROADMAP.md` — MVP scope, acceptance
    criteria, milestones M0–M4.
  - `docs/api/API.md` and `docs/api/openapi.yaml` — the HTTP contract, conventions, error codes,
    resumable upload protocol, streaming semantics.
  - `design/DESIGN.md`, `design/DESIGN_SYSTEM.md`, `design/tokens.json` and a self-contained
    `design/mockup.html` — UX flows, component specs, and a single source of truth for visual
    tokens.
  - `docs/qa/TESTING.md`, `docs/SECURITY.md`, and `docs/ops/*` — test strategy, threat model,
    deployment, CI/CD, observability, and the incident runbook.
  - `AGENTS.md`, `CONTRIBUTING.md`, `docs/GLOSSARY.md`, `.env.example`.

### Changed

- Nothing yet — no application code exists at this point.

### Deprecated

- Nothing.

### Removed

- Nothing.

### Fixed

- Nothing.

### Security

- No released version. The threat model and hardening baseline are established in
  [`docs/SECURITY.md`](docs/SECURITY.md) ahead of the first line of application code.

---

## Release conventions

- The `Unreleased` section accumulates during a milestone; on release it is renamed to the
  version with the release date and a new empty `Unreleased` section is added on top.
- Entries are written for the **user**, not the committer: "Uploads resume after a dropped
  connection", not "refactor ChunkWriter".
- Security-relevant changes get their own subsection entry and a note in the release notes,
  even when small.
- The version in `CHANGELOG.md`, `package.json`, the OpenAPI `info.version`, and the Docker
  image tag are the same string. CI asserts it.
