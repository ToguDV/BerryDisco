/**
 * Dev-only sign-in defaults: the address, email and password `pnpm dev:mobile` hands to Metro.
 *
 * Typing the LAN address and the `.env` account on every cold start is work that stops paying
 * after the first run, so a dev build fills both forms and signs itself in. Three rules keep that
 * from becoming a production behaviour:
 *
 * 1. **Only a dev bundle.** `__DEV__` is false in every `expo export`/Gradle build, so a release
 *    client never sees a default, and the three values are absent unless `scripts/dev-stack.sh`
 *    exported them anyway.
 * 2. **Only when all three exist.** A missing password leaves the app exactly as it is today:
 *    empty forms, manual connect. There is no half-configured state to explain.
 * 3. **Never in the repository.** The values come from `.env` (`ADMIN_EMAIL`, `ADMIN_PASSWORD`,
 *    `PORT` + the LAN address), which is gitignored, and are inlined by Expo's Babel preset as
 *    `process.env.EXPO_PUBLIC_*`.
 *
 * Not in `apiConfig`: that file is numbers the screens share, and this is a credential.
 */

import { parseServerOrigin } from './serverOrigin';

export type DevDefaults = {
  /** Scheme + host + port, no trailing slash — `parseServerOrigin`'s `origin`. */
  server: string;
  email: string;
  password: string;
};

/** The three variables Expo inlines, named here so the test can pass its own object. */
export type DevDefaultsEnv = {
  EXPO_PUBLIC_BERRYDISCO_DEV_SERVER?: string;
  EXPO_PUBLIC_BERRYDISCO_DEV_EMAIL?: string;
  EXPO_PUBLIC_BERRYDISCO_DEV_PASSWORD?: string;
};

/**
 * The values, or `null` when this build or this environment has no complete set.
 *
 * `env` and `dev` are parameters rather than constants so the rules above are testable; the
 * defaults are what ships, and they spell out `process.env.EXPO_PUBLIC_…` member by member
 * because that literal shape is what Expo's Babel preset rewrites — `env[X]` and `env[KEY]`
 * would not be inlined.
 */
export function readDevDefaults(
  env: DevDefaultsEnv = {
    EXPO_PUBLIC_BERRYDISCO_DEV_SERVER: process.env.EXPO_PUBLIC_BERRYDISCO_DEV_SERVER,
    EXPO_PUBLIC_BERRYDISCO_DEV_EMAIL: process.env.EXPO_PUBLIC_BERRYDISCO_DEV_EMAIL,
    EXPO_PUBLIC_BERRYDISCO_DEV_PASSWORD: process.env.EXPO_PUBLIC_BERRYDISCO_DEV_PASSWORD,
  },
  dev: boolean = __DEV__,
): DevDefaults | null {
  if (!dev) return null;
  const server = parseServerOrigin(env.EXPO_PUBLIC_BERRYDISCO_DEV_SERVER ?? '');
  const email = (env.EXPO_PUBLIC_BERRYDISCO_DEV_EMAIL ?? '').trim();
  const password = env.EXPO_PUBLIC_BERRYDISCO_DEV_PASSWORD ?? '';
  if (!server || !email || !password) return null;
  return { server: server.origin, email, password };
}
