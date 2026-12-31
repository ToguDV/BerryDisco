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
      '@berrydisco/redact': `${root}packages/redact/src/index.ts`,
      '@berrydisco/enrichment': `${root}packages/enrichment/src/index.ts`,
      '@berrydisco/lyrics': `${root}packages/lyrics/src/index.ts`,
      '@berrydisco/soulseek': `${root}packages/soulseek/src/index.ts`,
    },
  },
  test: {
    include: ['apps/**/*.test.{ts,tsx}', 'packages/**/*.test.{ts,tsx}', 'scripts/**/*.test.{ts,tsx}'],
    exclude: ['**/node_modules/**', '**/dist/**'],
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
      // Floors, not aspirations: the floors were set on 2026-12-14 under
      // @vitest/coverage-v8 4.1.12 from the post-slice run. The 2026-12-21 merged-tree run
      // measured 70.11% lines / 56.83% branches / 63.18% functions / 67.54% statements
      // over 9349 lines / 6890 branches / 2181 functions / 10697 statements (117 files
      // / 1046 cases; the 2026-12-14 post-slice run measured 67.43/54.25/59.42/64.66 over
      // 107 files / 947 cases, and the pre-slice 2026-12-14 run 64.98/50.13/57.00/62.21
      // over 96 files / 821 cases). The functions floor rose from 55 to 56 in the
      // 2026-12-14 audit commit (the redaction helpers moved to `packages/redact` and the
      // SQL moved out of `routes/`, so the measured axis rose); the other three kept
      // their conservative slack and remain green.
      // The floors set on 2026-12-11 (59/76/81/59, desktop 33/74/67/33,
      // stream.ts 86/87/100/86) were measured under coverage-v8 3.2.x counting
      // (921 functions / 4027 branches / 19 498 lines) and do not reproduce under
      // 4.x with the same suite and code: the branch/function denominators
      // roughly double while lines/statements stay comparable — the counter
      // changed, not the coverage. Floors are therefore re-set just under the
      // 4.x measurement, the repo's usual practice. That is not the AGENTS.md §8
      // case: no test was removed and no measured axis fell (lines/statements
      // rose). If a change raises coverage, raise the number in the same
      // commit; if our own tests cover less, the change needs a test or the
      // reduction is argued for in the PR — never a quieter floor.
      thresholds: {
        // The low branch/function floors are the 4.x counter's honest measurement:
        // `apps/desktop` is most of the uncovered denominator because its renderer
        // and Electron main process are exercised by the Playwright journeys (§7.3),
        // which run outside this coverage map — see docs/qa/TESTING.md §2.
        lines: 64,
        branches: 49,
        functions: 56,
        statements: 61,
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
          lines: 91, // measured 93.41% (85/91, 2026-12-12, cover-art branches included)
          branches: 82, // measured 84.78% (39/46)
          // 10/12: the derivative-enqueue failure log and the stream read-error
          // handler are fault-injection paths with no harness seam today.
          functions: 82, // measured 83.33% (10/12)
          statements: 90, // measured 91.84% (90/98)
        },
        // Measured 2026-12-21 on the merged tree under coverage-v8 4.1.12 (see the global
        // note): lines 52.27% (2245/4295), statements 50.61% (2538/5015), branches
        // 42.60% (1491/3500), functions 45.37% (549/1210). The line floor's slack is
        // about 441 covered lines (42% of 4295 = 1804 against 2245 measured), so the
        // floors stay at their conservative 42/32/35/40 values.
        'apps/desktop/**': {
          lines: 42,
          branches: 32,
          functions: 35,
          statements: 40,
        },
      },
    },
  },
});
