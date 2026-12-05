# Changelog

All notable changes to this project are documented here.
Format: [Keep a Changelog](https://keepachangelog.com/en/1.1.0/). Versioning:
[Semantic Versioning](https://semver.org/spec/v2.0.0.html), with `0.x` versions treated as
unstable snapshots until the M2 exit criteria in [`docs/product/ROADMAP.md`](docs/product/ROADMAP.md)
are met (first `1.0.0`).

## [Unreleased]

### Added

- **M2 desktop client (core MVP flows):**
  - `apps/desktop`: Electron main/preload/renderer with React 19, Vite, TanStack Query,
    Zustand and React Router. Main owns token custody (`safeStorage` with a memory-only
    fallback), refresh single-flight, resumable uploads persisted across launches, playback
    telemetry batching and a loopback media proxy so the renderer never sees a token.
  - Screens: connect/login, tracks/albums/artists/genres with cursor pagination, album/artist/
    genre detail, playlists (manual + smart rule editor), Needs review, metadata edit, upload
    drawer, persistent player bar and queue, settings with capabilities and sign-out.
  - `packages/design-tokens`: `design/tokens.json` → committed `tokens.css` and `tokens.json`;
    no raw visual values in the renderer. `packages/contracts/src/ipc.ts` declares the typed,
    Zod-validated IPC surface shared by main and preload.
  - AppImage packaging and NSIS configuration; Windows packaging is configured but not tested
    on the Linux development host.

M2 remains open on: the Android client, a scripted Playwright E2E for the packaged desktop app
(the M2 verification was a manual end-to-end run against a real server), and Windows NSIS
packaging validation.

- **M1 backend (implementation of the frozen v1 contract):**
  - pnpm monorepo with `packages/contracts` (generated OpenAPI types + Zod request schemas),
    `packages/db` (Drizzle schema, SQL migrations, pg-boss queues, UUIDv7), `packages/fs`
    (path policy, sanitisation, container detection, hashing), `packages/config` and
    `packages/test-utils`.
  - `apps/api`: Fastify 5 server implementing auth, tracks, albums, artists, genres, uploads,
    imports, Range streaming, covers, playlists, smart collections and playback events. One
    error envelope, request ids, weak ETags, cursor pagination, idempotency keys, rate limits,
    security headers and a readiness probe.
  - `apps/worker`: resumable-upload assembly, `import.upload`, `import.scan`, `library.gc`,
    tag parsing with `music-metadata`, cover extraction with `sharp`, canonical file placement,
    transaction-safe indexing and retry/dead-letter behaviour through pg-boss.
  - `apps/api/src/cli.ts`: `reset-password`, `revoke-sessions`, `unblock`, `rescan`, `gc`.
  - `deploy/`: multi-stage Dockerfile (bundled `dist/` entrypoints), Compose stack with
    Postgres/api/worker, Caddy TLS profile and a backup script.
  - Tests: unit tests for paths/detection/rules/contracts and integration tests against real
    Postgres for auth rotation, uploads/imports, browse/edit/delete, Range/ETag streaming,
    playlists, smart rules, collections and playback dedupe.
  - CI workflow: docs links, contract drift, typecheck, lint, tests with a Postgres service and
    a Docker image build.


- **Documentation foundation (M0):**
  - `docs/ARCHITECTURE.md` — system context, container view, monorepo layout, data model,
    upload/streaming flows, cross-cutting concerns, risks.
  - 13 Architecture Decision Records (`docs/adr/`) covering toolchain, backend runtime, storage,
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

- **Contract direction reversed in ADR-0014:** the reviewed OpenAPI document remains the source; TypeScript types are generated from it and Zod request schemas are checked against it. ADR-0008 is superseded on that point, not on contract-first.
- **`SmartRule.field` gained `metadataConfidence`** (additive within v1) so the seeded
  "Needs review" collection is expressible with the same closed rule vocabulary as every other
  collection. `docs/adr/0006` and `openapi.yaml` were updated together.
- **Failed-login counters are persisted in Postgres** (`login_failures`) instead of process
  memory, so a restart does not clear a lockout and `cli unblock` works across processes. The
  in-process limiter still handles short-window request throttling.
- **Container healthchecks use `GET /health`.** Readiness requires a Bearer token by contract;
  the Compose and quick-start probes were corrected accordingly.
- **Scope: playlists and smart collections moved from M3 into the MVP** (owner decision,
  2026-12-05). The API no longer marks `/playlists*` and `/collections*` as reserved; AC-26–AC-29
  define their acceptance. Roadmap effort and totals were re-estimated accordingly.
- **Design policy: restraint is normative.** `DESIGN.md` gains rules R1–R5 and a copy budget:
  no gradients, glows, shimmer or decorative blur; no helper text, subtitles or explainer
  paragraphs in the interface; icons and shapes before words. Tokens v1.2.0 removes the gradient
  group and `shadow.glow-accent` and adds flat cover colours (`color.artwork.*`).

### Deprecated

- Nothing.

### Removed

- Nothing.

### Fixed

- **Streaming descriptor ownership:** the API now creates the read stream from the retained
  `FileHandle` instead of passing a raw fd from a collectable handle. The desktop playback E2E
  reproduced an `EBADF`/process exit when the handle was finalized mid-stream; the stream route
  now owns the descriptor for its lifetime and a repeated-range test covers it.

### Security

- Auth: Argon2id (OWASP baseline), rotating opaque refresh tokens hashed at rest, reuse
  detection that revokes the family, uniform `invalid_grant`, constant-time unknown-account
  verification and login lockout.
- Uploads: extension + magic-byte allow-list, sha256 dedupe, disk-space preflight, chunk
  `Content-Range` validation, checksum verification and no archive extraction.
- Files: every read/write goes through `resolveLibraryPath()` (traversal, control characters,
  Windows device names, symlink-escape checks, `O_NOFOLLOW`), and tag-derived path segments are
  sanitised.
- HTTP: empty CORS allow-list by default, security headers, redacted logs, request ids, rate
  limits and no stack traces in error responses.
- Containers: non-root user, read-only root filesystem, `cap_drop: ALL`,
  `no-new-privileges`.

---

## Release conventions

- The `Unreleased` section accumulates during a milestone; on release it is renamed to the
  version with the release date and a new empty `Unreleased` section is added on top.
- Entries are written for the **user**, not the committer: "Uploads resume after a dropped
  connection", not "refactor ChunkWriter".
- Security-relevant changes get their own subsection entry and a note in the release notes,
  even when small.
- The application version in `CHANGELOG.md`, `package.json` and the Docker image tag are the
  same string. The OpenAPI `info.version` is the contract version (`1.0.0` for the frozen v1
  document), not the server semver; `/server/info` reports both `version` and `apiVersion`.
