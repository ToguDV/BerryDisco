# 0010 — Testing strategy and CI gates

- **Status:** Accepted (2026-12-05); amended 2026-12-06 (mobile gates), 2026-12-07 (E2E window), 2026-12-10 (contract gates) and 2026-12-14 (Android client removed)
- **Date:** 2026-12-05
- **Affects:** `apps/*`, `packages/*`, `.github/workflows/`

> **Amendment (2026-12-06):** **the mobile client is React Native, so layers 3 and 4 and the golden
> tests ship in a different shape.** The Decision below names `flutter integration_test` and Flutter
> goldens because that was the client when the strategy was written;
> [0018](0018-react-native-client.md) replaced the Flutter client. What exists at HEAD:
>
> | Layer below | Gate today |
> | --- | --- |
> | Contract (3) | `pnpm contract:check` (the document resolves, every operation has an id and a row in `API.md`, committed types are current) plus `apps/api/test/integration/contract.test.ts` (the route table matches the document in both directions, [ADR-0014](0014-contract-source.md)). No Schemathesis, Prism or `oasdiff` run |
> | E2E (4) | The fifteen Playwright tests against the packaged Electron app in a hidden window, so the suite can run on a workstation without mapping one (the `desktop-e2e` job; [0020](0020-e2e-without-visible-windows.md)). The mobile client has **no device or emulator run**: its gate is the design gate — `expo export --platform web` rendered through `react-native-web` in Playwright at 390 × 844 — plus the Android manifest asserted from Gradle's merged output in the blocking `manifest` job |
> | Goldens | No Flutter goldens and no committed pixel baselines on either client: the mobile screenshots are review artefacts, and the desktop visual snapshots were never written |
>
> Two command claims in the Follow-up are also wrong today: there is no `test:contract` script, and
> `pnpm verify` is five gates plus two generated-artefact diffs (`docs:check` → `contract:check` →
> `typecheck` → `lint` → `test`, then `contract:types` and `tokens` each followed by `git diff
> --exit-code`), not six stages — `test:unit` and `test:integration` are not separate stages,
> because `pnpm test` runs both in one Vitest invocation. `docs/qa/TESTING.md` §9 is the current
> table. Nothing else changed: fast feedback, a test with every bug fix, and coverage as a signal
> rather than a gate.

> **Amendment (2026-12-07):** **the desktop E2E suite no longer maps a window.** It is the same
> twelve tests, launched by the same launcher against the same packaged binary, but
> `apps/desktop/e2e/support/app.ts` passes `BERRYDISCO_E2E_WINDOW=hidden` and the main process
> skips `show()` for that run ([0020](0020-e2e-without-visible-windows.md)). CI still runs
> `xvfb-run -a pnpm test:e2e:desktop`: the GTK window object needs an X server even unmapped, and
> the framebuffer is what makes the job independent of a desktop. The layer's purpose, its count
> and its blocking status do not change.

> **Amendment (2026-12-10):** **layer 3 now includes document lint and breaking-change
> detection.** The 2026-12-06 table above is a dated record and stays as written; what has
> changed since is that `pnpm contract:lint` (Redocly, `redocly.yaml`) runs inside
> `pnpm verify`, and a PR-only `contract-breaking` CI job runs a pinned, checksum-verified
> `oasdiff` against the PR base (`docs/qa/TESTING.md` §5). Schemathesis and Prism still do not
> run, for the reasons recorded there. Nothing else in the Decision changes, but two counts in the
> 2026-12-06 table are dated: the desktop suite is **seventeen** journeys in ten spec files (not
> fifteen), and four opt-in desktop visual baselines are committed under
> `apps/desktop/e2e/specs/__screenshots__/visual.spec.ts/` (`pnpm test:e2e:visual`, host-bound;
> TESTING §2 and §12.1).

> **Amendment (2026-12-11):** **the desktop suite carries an artist-radio journey and its first
> rendered-component Vitest suites.** The suite is **eighteen** journeys in ten spec files, and
> axe scans **sixteen** states (§7.3, §10); `ArtistPage` and `useRadio` render under
> `@testing-library/react` + jsdom in Vitest (scoped coverage: 87.01 % and 100 % lines,
> TESTING §2). Nothing else in the Decision changes.

> **Amendment (2026-12-14):** **the Android gates are removed with the client.**
> [0023](0023-desktop-only-client.md) deleted `apps/mobile`, so the Jest layers, the 390 × 844
> design gate, the merged-manifest assertion and the APK compile jobs no longer exist. The four
> layers and the desktop journey suite are unchanged; `pnpm verify` now diffs contract types for
> `packages/contracts` and the desktop route table, and tokens for `packages/design-tokens/dist`
> only.

## Context

Solo maintainer, two client platforms, one server with security-relevant code (auth, uploads,
path resolution). Bugs in the library index are annoying; bugs in path resolution or refresh
rotation are serious. There is no QA team and no manual regression suite to hide behind, so the
tests that exist must be the ones that would actually have caught the bugs we will ship.

The expensive failure mode for a solo project is a slow, flaky suite that gets disabled. So the
strategy optimises for **fast feedback on the parts that break**, not for a coverage number.

## Options considered

| Option | Pros | Cons |
| --- | --- | --- |
| **A. Pragmatic pyramid: unit (fast, pure) → integration with real Postgres → contract tests → thin real e2e on both clients** | Real database catches SQL/migration bugs; contract tests catch drift; e2e kept thin so it stays reliable | Requires docker for integration tests; slower CI (~10 min) |
| B. Heavy e2e (Playwright + Flutter integration for everything) | Closest to the user | Slow, flaky, hard to debug, poor at pinning down *which* layer broke |
| C. Unit tests with mocks everywhere | Instant, no infrastructure | Mocks lie about SQL, file system and ffmpeg; the bugs that matter live at those seams |
| D. No tests, manual verification | Zero cost now | Every refactor becomes a re-test of the whole product; unacceptable for auth/file handling |

## Decision

**Four layers, each with a clear job:**

1. **Unit (Vitest, no I/O).** Pure domain: metadata normalisation, filename parsing, genre
   aliases, smart-collection rule compilation, path resolution ([ADR-0005](0005-audio-storage-and-streaming.md)),
   range header parsing, token claim validation. Target: 100% of branches in `domain/` and
   `lib/ranges.ts`.
2. **Integration (Vitest + real Postgres, real temp filesystem).** Repositories, migrations,
   upload → import → stream end to end in-process, pg-boss job execution, ETag/304 behaviour.
   Never mock the database.
3. **Contract (Schemathesis/Prism against `openapi.yaml` + a route-manifest test).** Every
   registered route must appear in the spec, and every spec operation must exist. Fuzz generated
   inputs for 4xx correctness. Breaking-change detection on PRs (`oasdiff`).
4. **E2E (thin, real binaries).** Playwright against the packaged Electron app (login, upload 3
   files with one duplicate, play, seek, offline banner) and `flutter integration_test` on an
   emulator (login, upload, play, download-for-offline). One happy path each, plus the flows
   that are impossible to unit test.

Plus: **golden/snapshot tests for design tokens and design-system components** (Flutter goldens
at 1.0/1.3/2.0 text scale; Playwright visual snapshots for the desktop shell at 1280/1440).

Rules:

- Every bug fix lands with a test that fails without the fix. No exceptions for "obvious" fixes.
- No `sleep` in tests. Wait on conditions (`expect.poll`, `pumpAndSettle`, MSW handlers).
- Fixed clocks and seeded randomness; fixtures are files, not generated strings.
- A flaky test is quarantined within 24 h (`test.fixme` + issue) and fixed or deleted; max 2 CI
  retries, and a retry is a bug report, not a fix.
- Coverage is a signal, not a gate — except the security-critical paths listed above.

## Consequences

**Positive**
- The suite finds real bugs (migration drift, range off-by-one, refresh race) before users do.
- E2E stays small enough to trust; when it fails, it means something.
- Contract tests make drift impossible to merge, which is the whole point of
  [ADR-0008](0008-contract-first-api.md).

**Negative / accepted costs**
- Integration tests need Docker locally and a Postgres service container in CI. Documented in
  `CONTRIBUTING.md`; `pnpm test` falls back to unit-only with a warning if Docker is absent.
- ~10 minutes of CI per PR. Acceptable; Turborepo caching brings it under 5 for docs/UI-only PRs.
- Maintaining 12 audio fixtures adds ~15 MB to the repo. Accepted (no LFS; sample files are
  small, one of each edge case).

**Follow-up**
- Commands: `pnpm test:unit`, `pnpm test:integration`, `pnpm test:contract`, `pnpm test:e2e`,
  and `pnpm verify` = lint + typecheck + unit + integration + contract + generated-artefact diff.
- CI gates table lives in `docs/qa/TESTING.md` §9 and `docs/ops/CI_CD.md`.
- Nightly e2e against a docker-compose stack, plus a weekly dependency-audit job.

## Revisit if

CI exceeds ~15 minutes on a normal PR (then split integration into a merge-queue job), or the
Flutter golden tests become the main source of false failures (then reduce to the design-system
package only).
