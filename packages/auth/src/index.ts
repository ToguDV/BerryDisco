/**
 * Password hashing, the password policy and the single-user bootstrap.
 *
 * These four functions used to live in `apps/api/src/lib/auth.ts`, and `packages/test-utils`
 * reached across the package boundary to import one of them (`../../../apps/api/src/lib/auth.js`).
 * That made a package depend on an application, which inverts the layering AGENTS.md §5 asks for:
 * packages are libraries, apps compose them. The code moved here, `apps/api` re-exports it
 * unchanged, and `packages/test-utils` now imports the package ([HANDOFF §6 gap
 * 9](../../../docs/ARCHITECTURE.md)).
 *
 * What did NOT move: tokens, refresh sessions, login throttling and everything else that needs the
 * HTTP envelope (`errors.ts`) or the request clock. Those stay in the API, because they are
 * application behaviour, not a library.
 */
import { Algorithm, hash as argonHash, verify as argonVerify } from '@node-rs/argon2';
import type { AppConfig } from '@berrydisco/config';
import { uuidv7, type Sql } from '@berrydisco/db';

/**
 * Argon2id parameters. `needsRehash()` reads `m=19456,t=2,p=1` back out of a stored hash, so
 * changing these values silently stops rehashing old passwords: change the string there too.
 */
const ARGON = {
  algorithm: Algorithm.Argon2id,
  memoryCost: 19_456,
  timeCost: 2,
  parallelism: 1,
  outputLen: 32,
} as const;

const COMMON_PASSWORDS = new Set([
  'password',
  'password1',
  'password123',
  '123456789012',
  'qwertyuiop12',
  'letmein12345',
  'changeme1234',
  'admin1234567',
  'iloveyou1234',
  'welcome12345',
]);

/**
 * Returns a human-readable reason, or `null` when the password is acceptable. Called at the
 * boundary (first boot, `reset-password`), never in a hot path: comparing against a set is cheap,
 * but the policy is a product decision and belongs with its inputs.
 */
export function validatePasswordPolicy(password: string, email: string): string | null {
  if (password.length < 12) return 'password must be at least 12 characters';
  if (password.length > 256) return 'password must be at most 256 characters';
  const local = email.split('@')[0]?.toLowerCase() ?? '';
  if (local && password.toLowerCase() === local) return 'password must not equal the email local part';
  if (COMMON_PASSWORDS.has(password.toLowerCase())) return 'password is too common';
  return null;
}

export async function hashPassword(password: string): Promise<string> {
  return argonHash(password, ARGON);
}

/**
 * `false` rather than a throw on a malformed hash: the caller is comparing against user input, and
 * a corrupt row must read as "wrong password", not as a 500 that tells the caller the row is odd.
 */
export async function verifyPassword(hash: string, password: string): Promise<boolean> {
  try {
    return await argonVerify(hash, password);
  } catch {
    return false;
  }
}

/** True when a stored hash predates the current Argon2id parameters. */
export function needsRehash(hash: string): boolean {
  return !hash.startsWith('$argon2id$') || !hash.includes('m=19456,t=2,p=1');
}

/** The two variables the bootstrap needs; `AppConfig` satisfies this structurally. */
export type BootstrapConfig = Pick<AppConfig, 'ADMIN_EMAIL' | 'ADMIN_PASSWORD'>;

export interface BootstrapUserRow {
  id: string;
}

/**
 * Creates the single user on first boot and returns its id; a no-op after that.
 *
 * AC: "the account is created on first boot only, and editing the environment later has no
 * effect" (`docs/ops/DEPLOYMENT.md` §2, `docs/ops/RUNBOOK.md` §1). That is why this returns the
 * existing id instead of updating the row: a password change goes through the client or the CLI,
 * so a stale `.env` cannot silently reset an account.
 */
export async function ensureAdminUser(sql: Sql, config: BootstrapConfig): Promise<string> {
  const existing = await sql<BootstrapUserRow[]>`SELECT id FROM users LIMIT 1`;
  if (existing.length > 0) return existing[0]!.id;

  if (!config.ADMIN_PASSWORD) {
    throw new Error('ADMIN_PASSWORD is required on first boot; set it in .env and restart.');
  }
  const policyError = validatePasswordPolicy(config.ADMIN_PASSWORD, config.ADMIN_EMAIL);
  if (policyError) {
    throw new Error(`ADMIN_PASSWORD is not acceptable: ${policyError}`);
  }

  const id = uuidv7();
  const passwordHash = await hashPassword(config.ADMIN_PASSWORD);
  const displayName = config.ADMIN_EMAIL.split('@')[0] ?? 'Owner';
  await sql`
    INSERT INTO users (id, email, display_name, password_hash)
    VALUES (${id}, ${config.ADMIN_EMAIL.toLowerCase()}, ${displayName}, ${passwordHash})
    ON CONFLICT (email) DO NOTHING
  `;
  const row = await sql<BootstrapUserRow[]>`SELECT id FROM users LIMIT 1`;
  if (!row[0]) throw new Error('Failed to bootstrap the admin account');
  return row[0].id;
}
