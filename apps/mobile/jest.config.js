/** @type {import('jest').Config} */
module.exports = {
  preset: 'jest-expo',
  // Jest defaults to one worker per core, and this suite's resident set scales with the worker
  // count: measured on a 12-core host on 2026-12-10 (RSS summed over the process tree every
  // 100 ms, `docs/qa/TESTING.md` §3.2), default ~12 workers peaked at 2 767 MiB / 643 % CPU;
  // 6 at 2 435 MiB / 528 %; 4 at 1 993 MiB / 396 %; 2 at 1 413 MiB / 226 % for 8.33 s of wall
  // against 6.04 s. Two workers is the default because this suite runs beside the API and
  // desktop suites on a workstation, where the peak is what swaps the machine; a dedicated CI
  // runner may override it with `--maxWorkers=100%`.
  maxWorkers: 2,
  setupFilesAfterEnv: ['<rootDir>/jest.setup.ts'],
  moduleNameMapper: { '^@/(.*)$': '<rootDir>/src/$1' },
  // `app/` is a route tree, and `expo-router` bundles every file inside it (`require.context`), so
  // no test may live there — importing `@testing-library/react-native` from a route breaks the
  // Android bundle on Node's `console`. The shell's test therefore sits in `__tests__/`, beside the
  // route tree, and `routeTree.test.ts` fails if a `*.test.*` file reappears under `app/`.
  testMatch: [
    '<rootDir>/src/**/*.test.ts',
    '<rootDir>/src/**/*.test.tsx',
    '<rootDir>/__tests__/**/*.test.ts',
    '<rootDir>/__tests__/**/*.test.tsx',
  ],
  testPathIgnorePatterns: ['/node_modules/', '/dist-web/', '/e2e/'],
  collectCoverageFrom: ['src/**/*.{ts,tsx}', '!src/**/*.test.{ts,tsx}'],
  // Measured floor (A11). Jest applies a glob threshold to each file it matches, not to the
  // glob's aggregate (unlike the root Vitest config), so the numbers below are per-file:
  // measured 2026-12-11 over 75 suites / 985 tests (`jest --coverage`, json-summary) — domain
  // per-file minima 75 statements / 66 functions / 73 lines, domain aggregate 88.7 / 76.7 /
  // 89.4 / 93.0, global (as the threshold sees it, over every collectCoverageFrom file)
  // 69.5 statements / 71.8 lines / 64.2 functions. Domain branches carry no per-file floor:
  // `upload/domain/uploadFileSource.ts` sits at 0% on its one default-parameter branch, which
  // would force the floor to zero; branches are gated by the global floor instead. Note
  // `pnpm test -- --coverage` does not reach this config (pnpm forwards `--coverage` as a
  // test-path pattern): run `pnpm exec jest --coverage` in this directory.
  coverageThreshold: {
    global: {
      statements: 64,
      branches: 60,
      functions: 58,
      lines: 66,
    },
    'src/features/*/domain/**': {
      statements: 70,
      functions: 60,
      lines: 70,
    },
  },
  // The design harness lives in e2e/ and is driven by Playwright, not Jest.
  moduleFileExtensions: ['ts', 'tsx', 'js', 'jsx', 'json', 'node'],
  // `jest-expo`'s default pattern does not include every ESM-only package this app imports.
  // `lucide-react-native` ships ESM behind its `react-native` export condition and must be
  // transformed like the React Native packages themselves, otherwise every screen test has to
  // mock the icon set (which would hide a broken icon name from the suite).
  transformIgnorePatterns: [
    'node_modules/(?!((jest-)?react-native|@react-native(-community)?|expo(nent)?|@expo(nent)?/.*|@expo-google-fonts/.*|react-navigation|@react-navigation/.*|@sentry/react-native|native-base|react-native-svg|lucide-react-native))',
  ],
};
