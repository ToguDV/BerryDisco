/**
 * Dev-only sign-in defaults: the address, email and password `pnpm dev:desktop` hands to Vite.
 *
 * Typing the `.env` account on every cold start is work that stops paying after the first run, so
 * a dev build fills the gate and signs itself in. Three rules keep that out of a release:
 *
 * 1. **Only a dev build.** `import.meta.env.DEV` is false in `electron-vite build`, so a packaged
 *    client never sees a default, and the three values are absent unless
 *    `scripts/dev-stack.sh` exported them anyway.
 * 2. **Only when all three exist.** A missing password leaves the gate exactly as it is today:
 *    empty fields, manual sign-in.
 * 3. **Never in the repository.** The values come from `.env` (`ADMIN_EMAIL`, `ADMIN_PASSWORD`,
 *    `PORT`), which is gitignored, and reach the renderer as `VITE_*` variables, the only prefix
 *    Vite exposes to it.
 *
 * The address is **not** normalised here: `main/config-store.ts` `normalizeServerUrl` is the one
 * description of what a server URL is, and `session.connect` applies it. A second parser in the
 * renderer would be a second answer to the same question.
 */

export type DevCredentials = {
  /** As written in the environment; the main process normalises it (`normalizeServerUrl`). */
  serverUrl: string;
  email: string;
  password: string;
};

/** The three variables Vite exposes, named here so the test can pass its own object. */
export type DevCredentialsEnv = {
  VITE_BERRYDISCO_DEV_SERVER?: string;
  VITE_BERRYDISCO_DEV_EMAIL?: string;
  VITE_BERRYDISCO_DEV_PASSWORD?: string;
};

/**
 * The values, or `null` when this build or this environment has no complete set.
 *
 * `env` and `dev` are parameters rather than constants so the rules above are testable; the
 * defaults are what ships.
 */
export function readDevCredentials(
  env: DevCredentialsEnv = import.meta.env,
  dev: boolean = Boolean(import.meta.env.DEV),
): DevCredentials | null {
  if (!dev) return null;
  const serverUrl = (env.VITE_BERRYDISCO_DEV_SERVER ?? '').trim();
  const email = (env.VITE_BERRYDISCO_DEV_EMAIL ?? '').trim();
  const password = env.VITE_BERRYDISCO_DEV_PASSWORD ?? '';
  if (!serverUrl || !email || !password) return null;
  return { serverUrl, email, password };
}
