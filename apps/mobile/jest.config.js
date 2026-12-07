/** @type {import('jest').Config} */
module.exports = {
  preset: 'jest-expo',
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
