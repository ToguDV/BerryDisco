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
      // Floors, not aspirations. Every number below is the value measured on 2026-12-07 with
      // `vitest run --coverage` on this host: 46 files, 372 cases, Postgres 16 on
      // 127.0.0.1:55432/bd_s5, 74-94 s wall clock, against `HEAD` ac61422 plus the working tree.
      // If a change raises coverage, raise the number in the same commit; if it lowers it, the
      // change needs a test or the reduction is argued for in the PR. Never lower a number here
      // to land a change (AGENTS.md §8).
      thresholds: {
        // Measured global over the 122 files matched by `include` (15 025 lines):
        //   lines 49.40%  branches 71.12%  functions 74.92%  statements 49.40%
        // The low global is honest, not a harness fault: `apps/desktop` alone is 62 of those 122
        // files at 24.08% lines, because its renderer and Electron main process are exercised by
        // the seven Playwright journeys (§7.3), which run outside this coverage map — see
        // docs/qa/TESTING.md §2.
        // The floor sits 2 points under the measurement because other work was landing in this
        // tree while it was taken: five consecutive runs of the same suite on 2026-12-07 measured
        // 48.95 … 49.42 lines and 70.63 … 71.16 branches as files appeared and changed. Re-measure
        // on a settled tree and raise these to the rounded measurement (49 / 71 / 74 / 49).
        lines: 47,
        branches: 68,
        functions: 72,
        statements: 47,
        // Security-critical paths named by ADR-0010 and docs/qa/TESTING.md §2. The requested
        // 100% of `domain/` branches and of `lib/ranges.ts` is NOT met and NOT gated here:
        // `domain/rules.ts` measures 64.81% branches and `lib/ranges.ts` does not exist in this
        // tree at all — the `parseRange` parser lives inline and unexported in
        // `apps/api/src/routes/stream.ts`. Both are listed in docs/qa/TESTING.md §2.
        // Both files are stable across the runs above, so each floor is the measurement itself.
        // The precise split of the global (2026-12-07, lines / branches / functions): apps/api
        // 77.07 / 73.39 / 87.77; apps/worker 75.93 / 65.80 / 94.44; apps/desktop 24.08 / 71.81 /
        // 59.11; packages/auth 93.44 / 68.18 / 100; packages/config 49.45 / 100 / 60;
        // packages/contracts 91.57 / 58.82 / 87.50; packages/db 82.06 / 80.95 / 34.48;
        // packages/fs 89.14 / 78.87 / 89.29. Statements equal lines for every group.
        'apps/api/src/domain/**': {
          lines: 77, // measured 77.88% (domain/rules.ts, 104 lines)
          branches: 64, // measured 64.81% (54 branches)
          functions: 100, // measured 100% — every function is reached
          statements: 77, // measured 77.88%
        },
        'apps/api/src/routes/stream.ts': {
          lines: 83, // measured 83.33% (162 lines)
          branches: 81, // measured 81.69% (71 branches) — the `Range` / 416 / ETag parser
          functions: 100, // measured 100%
          statements: 83, // measured 83.33%
        },
      },
    },
  },
});
