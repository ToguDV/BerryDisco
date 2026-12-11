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
      // Floors, not aspirations. Every number below is the value measured on 2026-12-11 with
      // `vitest run --coverage` on this host (Postgres 16 on 127.0.0.1:55432, a fresh
      // `berrydisco_run_*` test database from TEST_DATABASE_URL), superseding the earlier
      // 2026-12-11 figures (158 files / 19 136 lines at 57.26 / 75.53–75.56 / 80.86), which no
      // longer match the tree: the `include` glob now matches 160 files / 19 377 lines,
      // including the desktop renderer's `year-in-review.ts` and `hooks/useRadio.ts`. The
      // measurement is 58.67 lines, 75.77 branches and 81.27 functions, so each global floor
      // sits just under the measurement: a floor the gate itself cannot pass is not a floor,
      // it is noise. If a change raises coverage, raise the number in the same commit; if it
      // lowers it, the change needs a test or the reduction is argued for in the PR. Never
      // lower a number here to land a change (AGENTS.md §8).
      thresholds: {
        // Measured global over the 160 files matched by `include` (19 377 lines):
        //   lines 58.67%  branches 75.77%  functions 81.27%  statements = lines
        // The low global is honest, not a harness fault: `apps/desktop` is most of those
        // files (78 of 160) at 31.12% lines, because its renderer and Electron main process
        // are exercised by the Playwright journeys (§7.3), which run outside this coverage
        // map — see docs/qa/TESTING.md §2.
        lines: 58,
        branches: 75,
        functions: 81,
        statements: 58,
        // Security-critical paths named by ADR-0010 and docs/qa/TESTING.md §2.
        // `lib/ranges.ts` (extracted from `routes/stream.ts` on 2026-12-10, with
        // `apps/api/src/lib/ranges.test.ts`) meets ADR-0010's requested 100% on every
        // axis, so it is gated at exactly that. `domain/` branches remain the open
        // deviation: `domain/rules.ts` measures 64.81% branches against the requested
        // 100%, and its floor stays at the measurement rather than the aspiration; the
        // `domain/**` glob floor below is the aggregate of `rules.ts` with
        // `domain/recommendations.ts` (100% on every axis).
        // The precise split of the global (2026-12-11, lines / branches / functions):
        // apps/api 84.02 / 77.78 / 91.89; apps/worker 83.48 / 72.77 / 96.69;
        // apps/desktop 31.12 / 73.85 / 68.82; packages/auth 93.44 / 68.18 / 100;
        // packages/config 95.20 / 81.08 / 100; packages/contracts 93.03 / 69.39 / 90;
        // packages/db 86.83 / 91.84 / 42.42; packages/fs 95.31 / 85.04 / 93.33.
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
      },
    },
  },
});
