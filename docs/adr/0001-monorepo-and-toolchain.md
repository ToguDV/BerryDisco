# 0001 — Monorepo layout and toolchain

- **Status:** Accepted
- **Date:** 2026-12-05
- **Affects:** repository root, `package.json`

> **Amendment (2026-12-05):** **Turborepo is not used.** The options table and the decision below
> describe what was considered when the layout was chosen; what shipped is pnpm workspaces driven
> by root `package.json` scripts (`pnpm verify`, `pnpm test:unit`, `pnpm test:integration`), with
> no `turbo.json`, no task graph and no remote cache. Root scripts are the whole change detector;
> CI runs one `verify` job ([../ops/CI_CD.md](../ops/CI_CD.md) §4). The Flutter client is outside
> pnpm and outside `verify` ([../qa/TESTING.md](../qa/TESTING.md) §9).

## Context

Three deliverables evolve together: a Node backend (shared by two processes), an Electron app
written in TypeScript/React, and a Flutter Android app. The API contract and the design tokens
are consumed by both clients. A solo maintainer needs one command to verify "does the whole
thing still work" and needs cross-cutting changes (a new field on `track`, a new colour) to be
one commit rather than three synchronised PRs across repos.

Flutter has its own build system (`pub`, Gradle) and cannot be a pnpm workspace member.

## Options considered

| Option | Pros | Cons |
| --- | --- | --- |
| **A. pnpm workspaces + Turborepo; Flutter as a plain directory driven by the task runner** | Native workspace linking and strict `node_modules`; Turborepo caches and understands the task graph; Flutter stays idiomatic | Two package managers (`pnpm` + `pub`); Turborepo must shell out to `flutter test/analyze` |
| B. Nx with its Flutter plugin | One tool for JS + Flutter, generators, graph UI | Nx's ecosystem around Flutter is thin; config surface is large; opinionated executors leak into the repo |
| C. Melos (Dart) for everything | Native to Dart devs | Dart-first tooling brings nothing to the Node side; duplicate task definitions |
| D. Separate repositories | Independent release cadence, clean CI | Contract/token changes become multi-repo coordination; the exact pain this project exists to avoid |

## Decision

**pnpm workspaces for `apps/{api,worker,desktop}` and `packages/*`; `apps/mobile` stays a normal
Flutter project driven by its own toolchain (`flutter analyze`, `flutter test`).**

As decided in 2026-12-05 this sentence named Turborepo as the orchestrator and exposed Flutter to
it through two scripts. That half was not built: see the amendment above. The workspace layout
itself is what shipped and is what the rest of this ADR is about.

Flutter is not a workspace member and must not be wrapped in a JS package — the wrapper becomes
a maintenance burden the moment Gradle enters the picture.

## Consequences

**Positive**
- `pnpm install` links `@berrydisco/contracts` and `@berrydisco/design-tokens` into consumers
  without publishing.
- One `pnpm verify` covers the server, the packages and the desktop client; the Flutter client has
  its own gates, because it needs neither `node_modules` nor the other apps' toolchain.
- Dependency direction is enforced by import paths and the contract check, not by a task graph.

**Negative / accepted costs**
- Two package managers to learn. Mitigated by documenting exact commands in `CONTRIBUTING.md`;
  nobody needs to know both to touch one app.
- One root `lint`/`typecheck`/`test` run over the whole workspace, so a one-line change pays for the
  full suite. Accepted for a repository this size (~20 s of Vitest); the task runner is the thing
  that would fix it, and it is not used (see the amendment).
- `node_modules` inside a monorepo can confuse Electron packaging; `electron-builder` must be
  told to trace workspace deps (`nodeGypRebuild`, `asarUnpack`). Documented in the release
  runbook.

**Follow-up**
- Pin Node and pnpm versions via `engines` + `.nvmrc` / `packageManager` field.

## Revisit if

CI time makes a single workspace-wide run impractical (revisit the task runner that was rejected
here, or split the gate by path), or the Flutter app grows its own multi-package structure (then:
Melos **inside** `apps/mobile`, not across the repo).
