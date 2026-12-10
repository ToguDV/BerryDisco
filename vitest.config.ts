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
      // `vitest run --coverage` on this host (Postgres 16 on 127.0.0.1:55432, an isolated
      // `berrydisco_cov_gates` database so the shared test database could not skew the run),
      // superseding the 2026-12-07 measurement, which was taken while other work was landing
      // in the same tree and therefore sat 2 points under its own numbers. Two consecutive
      // runs on 2026-12-10 measured 49.00 and 48.86 lines (branches 71.50 and 71.48), so the
      // global line floor sits just under the lower run rather than at a single run's peak:
      // a floor the gate itself cannot pass twice is not a floor, it is noise.
      // If a change raises coverage, raise the number in the same commit; if it lowers it, the
      // change needs a test or the reduction is argued for in the PR. Never lower a number here
      // to land a change (AGENTS.md §8) — the one reduction below (`routes/stream.ts` lines)
      // is not a coverage loss: the covered `parseRange` lines moved out of that file into
      // `lib/ranges.ts`, which is now gated at 100% instead.
      thresholds: {
        // Measured global over the 126 files matched by `include` (15 316 lines):
        //   lines 48.86-49.00%  branches 71.48-71.50%  functions 74.88%  statements = lines
        // The low global is honest, not a harness fault: `apps/desktop` is most of those
        // files at ~24% lines, because its renderer and Electron main process are exercised
        // by the Playwright journeys (§7.3), which run outside this coverage map — see
        // docs/qa/TESTING.md §2.
        lines: 48,
        branches: 71,
        functions: 74,
        statements: 48,
        // Security-critical paths named by ADR-0010 and docs/qa/TESTING.md §2.
        // `lib/ranges.ts` now exists (extracted from `routes/stream.ts` on 2026-12-10, with
        // `apps/api/src/lib/ranges.test.ts`) and meets ADR-0010's requested 100% on every
        // axis, so it is gated at exactly that. `domain/` branches remain the open
        // deviation: `domain/rules.ts` measures 64.81% branches against the requested
        // 100%, and its floor stays at the measurement rather than the aspiration.
        // The precise split of the global (2026-12-07, lines / branches / functions): apps/api
        // 77.07 / 73.39 / 87.77; apps/worker 75.93 / 65.80 / 94.44; apps/desktop 24.08 / 71.81 /
        // 59.11; packages/auth 93.44 / 68.18 / 100; packages/config 49.45 / 100 / 60;
        // packages/contracts 91.57 / 58.82 / 87.50; packages/db 82.06 / 80.95 / 34.48;
        // packages/fs 89.14 / 78.87 / 89.29. Statements equal lines for every group.
        'apps/api/src/domain/**': {
          lines: 77, // measured 77.88% (domain/rules.ts, 104 lines)
          branches: 64, // measured 64.81% (54 branches) — ADR-0010 deviation, see TESTING.md §2
          functions: 100, // measured 100% — every function is reached
          statements: 77, // measured 77.88%
        },
        'apps/api/src/lib/ranges.ts': {
          lines: 100, // measured 100% (24 lines)
          branches: 100, // measured 100% (25 branches) — ADR-0010's named module, met
          functions: 100, // measured 100%
          statements: 100, // measured 100%
        },
        'apps/api/src/routes/stream.ts': {
          lines: 80, // measured 80.99% (142 lines; down from 83.33% only because the covered
          // `parseRange` lines moved to lib/ranges.ts, gated at 100% above)
          branches: 83, // measured 83.72% (43 branches) — up from 81.69% for the same reason
          functions: 100, // measured 100%
          statements: 80, // measured 80.99%
        },
      },
    },
  },
});
