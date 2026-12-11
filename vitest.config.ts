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
    include: ['apps/**/*.test.{ts,tsx}', 'packages/**/*.test.{ts,tsx}'],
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
      // Floors, not aspirations. Every number below is the value measured on 2026-12-10 with
      // `vitest run --coverage` on this host (Postgres 16 on 127.0.0.1:55432, the isolated
      // `berrydisco_lane_gates` database), on the current tree: the `include` glob matches
      // 158 files / 19 051 lines (the earlier 18 833-line figure predates this tree). Two
      // consecutive runs measured lines 59.73% on both, branches 75.71% on both
      // (2905/3837 then 2906/3838) and functions 80.38% on both, so each global floor sits
      // just under the lower run rather than at a single run's peak: a floor the gate itself
      // cannot pass twice is not a floor, it is noise. Before the renderer component suites
      // (main's config, the two `.tsx` suites removed) the same tree measured global lines
      // 57.07% (10874/19051), branches 75.57% and functions 80.84% (688/851): the suites
      // raised lines and branches but *lowered* functions to 80.38% (713/887), because they
      // pull 36 more functions into the v8 map while covering only 25 of them. That drop is
      // the recorded exception to the rule below; the functions floor stays at 80.
      // If a change raises coverage, raise the number in the same commit; if it lowers it, the
      // change needs a test or the reduction is argued for in the PR. Never lower a number here
      // to land a change (AGENTS.md §8).
      thresholds: {
        // Measured global over the 158 files matched by `include` (19 051 lines):
        //   lines 59.73%  branches 75.71%  functions 80.38%  statements = lines
        // The low global is honest, not a harness fault: `apps/desktop` is most of those
        // files (76 of 158) at 33.74% lines after the renderer component tests (28.36% before
        // them), because its renderer and Electron main process
        // are exercised by the Playwright journeys (§7.3), which run outside this coverage
        // map — see docs/qa/TESTING.md §2.
        lines: 59,
        branches: 75,
        functions: 80,
        statements: 59,
        // Security-critical paths named by ADR-0010 and docs/qa/TESTING.md §2.
        // `lib/ranges.ts` (extracted from `routes/stream.ts` on 2026-12-10, with
        // `apps/api/src/lib/ranges.test.ts`) meets ADR-0010's requested 100% on every
        // axis, so it is gated at exactly that. `domain/` branches remain the open
        // deviation: `domain/rules.ts` measures 64.81% branches against the requested
        // 100%, and its floor stays at the measurement rather than the aspiration; the
        // `domain/**` glob floor below is the aggregate of `rules.ts` with
        // `domain/recommendations.ts` (100% on every axis).
        // The precise split of the global (2026-12-10, the two runs above, lines /
        // branches / functions): apps/api 83.71 / 77.74 / 91.86; apps/worker 82.59 / 71.63 /
        // 96.58; apps/desktop 33.74 / 74.50 / 67.45 (after the renderer component tests; see
        // the `apps/desktop/**` floor below for the observed branch spread); packages/auth
        // 93.44 / 68.18 / 100;
        // packages/config 94.78 / 81.08 / 100; packages/contracts 93.03 / 69.39 / 90;
        // packages/db 86.83 / 91.67 / 42.42; packages/fs 95.31 / 84.86 / 93.33.
        // Statements equal lines for every group.
        'apps/api/src/domain/**': {
          lines: 82, // measured 82.31% aggregate (rules.ts 77.88% of 104 lines; recommendations.ts 100% of 26)
          branches: 71, // measured 71.21% aggregate (rules.ts 64.81% of 54 branches — the ADR-0010 deviation, see TESTING.md §2)
          functions: 100, // measured 100% — every function is reached
          statements: 82, // measured 82.31%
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
