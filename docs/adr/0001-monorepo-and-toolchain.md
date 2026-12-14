# 0001 — Monorepo layout and toolchain

- **Status:** Accepted (2026-12-05); amended 2026-12-05 (Turborepo), 2026-12-06 (React Native client) and 2026-12-14 (Android client removed)
- **Date:** 2026-12-05
- **Affects:** repository root, `package.json`

> **Amendment (2026-12-05):** **Turborepo is not used.** The options table and the decision below
> describe what was considered when the layout was chosen; what shipped is pnpm workspaces driven
> by root `package.json` scripts (`pnpm verify`, `pnpm test:unit`, `pnpm test:integration`), with
> no `turbo.json`, no task graph and no remote cache. Root scripts are the whole change detector;
> CI runs one `verify` job ([../ops/CI_CD.md](../ops/CI_CD.md) §4). The mobile client is outside
> pnpm and outside `verify` ([../qa/TESTING.md](../qa/TESTING.md) §9).

> **Amendment (2026-12-06):** **the third deliverable is React Native, not Flutter.** The Context,
> options and Decision below name `pub`, Gradle and `flutter analyze` because that was the client
> when the layout was chosen; [0018](0018-react-native-client.md) replaced it with an Expo app in
> TypeScript. The layout decision survives intact — `apps/mobile` is still not a pnpm workspace
> member — but it is now not a member for a different reason: the app keeps its own
> `pnpm-workspace.yaml` and its own lockfile because Metro needs a hoisted `node_modules`, not
> because it speaks a different package manager. What the toolchain change did alter: the app is
> driven by `pnpm --dir apps/mobile typecheck`, `pnpm --dir apps/mobile test` and
> `pnpm --dir apps/mobile test:e2e:design`, so one package manager now covers all three
> deliverables while `apps/mobile` stays outside root `pnpm install`.

> **Amendment (2026-12-14):** **there is one client and one pnpm workspace.**
> [0023](0023-desktop-only-client.md) removed the Android client, so the third deliverable and its
> separate workspace, lockfile and `--dir` commands are gone. The root workspace now contains
> `apps/api`, `apps/desktop`, `apps/worker` and `packages/*`; the layout decision itself (pnpm
> workspaces driven by root scripts, no task runner) is unchanged.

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
- One `pnpm verify` covers the server, the packages and the desktop client; the Android client
  (`apps/mobile`) has its own gates — `tsc`, Jest, the Playwright design gate and the blocking
  merged-manifest job — because it is a separate hoisted workspace (ADR-0018).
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
