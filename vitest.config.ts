import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vitest/config';

const root = fileURLToPath(new URL('.', import.meta.url));

export default defineConfig({
  resolve: {
    alias: {
      '@berrydisco/contracts': `${root}packages/contracts/src/index.ts`,
      '@berrydisco/config': `${root}packages/config/src/index.ts`,
      '@berrydisco/auth': `${root}packages/auth/src/index.ts`,
      '@berrydisco/db': `${root}packages/db/src/index.ts`,
      '@berrydisco/fs': `${root}packages/fs/src/index.ts`,
      '@berrydisco/test-utils': `${root}packages/test-utils/src/index.ts`,
    },
  },
  test: {
    include: ['apps/**/*.test.{ts,tsx}', 'packages/**/*.test.{ts,tsx}', 'scripts/**/*.test.{ts,tsx}'],
    exclude: ['**/node_modules/**', '**/dist/**', 'apps/mobile/**'],
    environment: 'node',
    // Integration suites share one Postgres database and truncate between files.
    fileParallelism: false,
    testTimeout: 30_000,
    hookTimeout: 60_000,
    env: {
      NODE_ENV: 'test',
      LOG_LEVEL: 'silent',
    },
    coverage: {
      provider: 'v8',
      // Coverage is opt-in: `pnpm coverage` (`vitest run --coverage`) sets this flag on the
      // command line. A plain `pnpm test` must not pay the instrumentation cost and must not
      // write a `coverage/` directory into the tree.
      enabled: false,
      // Measure the shipped source, including files no test imports (`all: true`, the default).
      // `apps/mobile` is a separate pnpm workspace with its own Jest runner (ADR-0018); its
      // coverage cannot be collected by this invocation, so it is not counted here.
      include: [
        'apps/api/src/**/*.ts',
        'apps/worker/src/**/*.ts',
        'apps/desktop/src/**/*.{ts,tsx}',
        'packages/*/src/**/*.{ts,tsx}',
      ],
      exclude: [
        // Compiled output, dependencies and type-only sources.
        '**/node_modules/**',
        '**/dist/**',
        '**/build/**',
        '**/*.d.ts',
        // Generated artefacts (AGENTS.md §2.9: change the source, regenerate).
        '**/generated/**',
        '**/*.g.ts',
        // Test code, harnesses and fixtures are not product surface.
        '**/*.test.{ts,tsx}',
        '**/test/**',
        '**/__tests__/**',
        'test/**',
        'apps/desktop/e2e/**',
        'packages/test-utils/**',
        // `server.ts` is 50 lines of process boot: it reads config, builds the app, calls
        // `listen()` and wires SIGINT/SIGTERM to `close()`. There is no branch or pure logic in
        // it to assert without starting a real listener, which every integration test already
        // does through `createHarness()` (`app.listen({ port: 0 })`). Excluded here rather than
        // left to drag the api line number down with code the suite exercises indirectly.
        'apps/api/src/server.ts',
      ],
      reporter: ['text', 'json-summary', 'lcov'],
      reportsDirectory: 'coverage',
      // Floors, not aspirations. Every number below is the value measured on 2026-12-10/11
      // with `vitest run --coverage` on this host (Postgres 16 on 127.0.0.1:55432, an
      // isolated coverage database). The global floors are the per-axis maximum of the two
      // branch measurements that were merged here: the second-pass tree integrating the
      // smart-rule, desktop-renderer and schema-snapshot branches measured functions
      // 723/895 = 80.78% on its combined tree (floors 59/76/80/59; per branch: rules
      // 57/76/80/57 at 57.19% lines / 80.84% functions over 158 files / 19 049 lines,
      // renderer 59/75/80/59 at 59.73% / 80.38%, schema-snapshot 57/75/81/57 at
      // 57.38-57.46% / 81.25% over 159 files / 19 159 lines), and the debt-closure tree
      // (search caps, analysis window, radio/year-in-review, recommendation bench)
      // measured 160 files / 19 377 lines at 58.67% lines, 75.77% branches and 81.27%
      // functions (floors 58/75/81/58). Per axis the higher floor wins: lines 59 (second-pass),
      // branches 76 (second-pass), functions 81 (debt-closure), statements 59
      // (second-pass) — the merged tree itself measured 2026-12-11 (`pnpm coverage`,
      // isolated `berrydisco_integrate_*` database) at 161 files / 19 498 lines: lines
      // 61.67% (12025/19498), branches 76.90% (3097/4027), functions 81.43% (750/921),
      // statements = lines, with `apps/desktop/**` at 36.42% lines / 75.64% branches
      // (1031/1363) / 69.31% functions — above every floor below, the desktop branch
      // floor included once `lib/errors.test.ts` pinned every error code's line.
      // The `domain/**` glob is gated at the ADR-0010 100% its rules suites measure
      // (the debt-closure tree predates those suites and measured the glob at
      // 82.31/71.21/100/82.31), and `apps/desktop/**` at 33/74/67/33 (see below). If a
      // change raises coverage, raise the number in the same commit; if it lowers it, the
      // change needs a test or the reduction is argued for in the PR. Never lower a
      // number here to land a change (AGENTS.md §8).
      thresholds: {
        // The low global is honest, not a harness fault: `apps/desktop` is most of those
        // files at ~31-34% lines after the renderer component tests (28.36% before them),
        // because its renderer and Electron main process are exercised by the Playwright
        // journeys (§7.3), which run outside this coverage map — see docs/qa/TESTING.md §2.
        lines: 59,
        branches: 76,
        functions: 81,
        statements: 59,
        // Security-critical paths named by ADR-0010 and docs/qa/TESTING.md §2.
        // `lib/ranges.ts` meets ADR-0010's requested 100% on every axis, gated at
        // exactly that. `domain/rules.ts` now meets it too: `rules.test.ts` exercises
        // every field, operator, artist branch and compiler fallback through
        // `rulesCondition`, and the unreachable `artist` case in `expression()` was
        // removed. Both files in the glob measure 100% on every axis, so the glob is
        // gated at exactly that; the other branch's 82/71 aggregate predates those
        // suites and is superseded by the higher measured value.
        // Statements equal lines for every group.
        'apps/api/src/domain/**': {
          lines: 100, // measured 100% aggregate (rules.ts 100% of 102 lines / 69 branches; recommendations.ts 100% of 26 lines / 12 branches)
          branches: 100, // measured 100% aggregate (81/81 branches) — the ADR-0010 floor, met
          functions: 100, // measured 100% — every function is reached
          statements: 100, // measured 100%
        },
        'apps/api/src/lib/ranges.ts': {
          lines: 100, // measured 100% (24 lines)
          branches: 100, // measured 100% (34 branches) — ADR-0010's named module, met
          functions: 100, // measured 100%
          statements: 100, // measured 100%
        },
        'apps/api/src/routes/stream.ts': {
          lines: 86, // measured 86.47% (207 lines)
          branches: 87, // measured 87.50% (64 branches)
          functions: 100, // measured 100%
          statements: 86, // measured 86.47%
        },
        // Renderer component tests (`DeleteTracksDialog.test.tsx`, `TrackTable.test.tsx`,
        // jsdom via a per-file docblock) landed 2026-12-10. Coverage runs on this host
        // measured lines 33.74% (3173/9405, identical on every run), branches in the
        // observed spread 74.40–74.52% (927/1246 to 930/1248 across four runs; 929/1247 =
        // 74.50% on the two runs recorded at the top of this block) and functions 67.45%
        // (259/384, identical on every run); statements = lines. The same command before
        // those suites measured 28.36% lines (2667/9405), 73.87% branches
        // and 67.24% functions. Floors sit just under the lower observed run (branches
        // 74 is 0.40 pp under the 74.40% low), as for the globals. The line floor's slack
        // is 69 covered lines (33% of 9405 = 3104 against 3173 measured), so it reds on a
        // regression of about 70 desktop lines — one deleted renderer suite — not on any
        // smaller loss.
        'apps/desktop/**': {
          lines: 33,
          branches: 74,
          functions: 67,
          statements: 33,
        },
      },
    },
  },
});
