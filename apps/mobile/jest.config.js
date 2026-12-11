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
  // Measured floor (A11, 2026-12-11 full run: domain aggregate ~92 statements / ~82 branches /
  // ~90 functions / ~93 lines; weakest domain dir: player statements 83.65, playlists branches
  // 71.42, telemetry functions 72.72). Thresholds sit below the aggregate with headroom, so a
  // real regression in domain logic fails a coverage run instead of passing silently.
  coverageThreshold: {
    'src/features/*/domain/**': {
      statements: 85,
      branches: 75,
      functions: 82,
      lines: 88,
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
