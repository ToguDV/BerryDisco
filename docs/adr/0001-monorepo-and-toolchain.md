# 0001 — Monorepo layout and toolchain

- **Status:** Accepted
- **Date:** 2026-12-05
- **Affects:** repository root, `package.json`, `turbo.json`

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

**pnpm workspaces for `apps/{api,worker,desktop}` and `packages/*`; Turborepo as the task
orchestrator; `apps/mobile` is a normal Flutter project exposed to Turborepo through two thin
scripts (`flutter:analyze`, `flutter:test`) so `pnpm verify` covers the entire monorepo.**

Flutter is not a workspace member and must not be wrapped in a JS package — the wrapper becomes
a maintenance burden the moment Gradle enters the picture.

## Consequences

**Positive**
- `pnpm install` links `@berrydisco/contracts` and `@berrydisco/design-tokens` into consumers
  without publishing.
- Turborepo's content-hash cache makes CI incremental; remote cache can be enabled later
  without restructuring.
- Dependency direction is expressed in `turbo.json` boundaries and enforced in CI.

**Negative / accepted costs**
- Two package managers to learn. Mitigated by documenting exact commands in `CONTRIBUTING.md`;
  nobody needs to know both to touch one app.
- Turborepo adds a config file and an initial learning curve versus raw pnpm scripts. Accepted:
  the task graph pays for itself at four packages.
- `node_modules` inside a monorepo can confuse Electron packaging; `electron-builder` must be
  told to trace workspace deps (`nodeGypRebuild`, `asarUnpack`). Documented in the release
  runbook.

**Follow-up**
- Add `turbo.json` remote cache only if CI time exceeds ~10 minutes.
- Pin Node and pnpm versions via `engines` + `.nvmrc` / `packageManager` field.

## Revisit if

The Flutter app grows its own multi-package structure (then: Melos **inside** `apps/mobile`,
not across the repo), or CI time makes a single monorepo impractical (>30 min even with cache).
