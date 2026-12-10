/**
 * SEC-27, the timing half — made falsifiable without a clock.
 *
 * The row asks for "mean response time within 15 % over 20 samples", which no shared CI container
 * can answer. Measured on this host (2026-12-07, 12 cores, other work running): argon2id m=19456
 * t=2 p=1 alone costs 14.6-18.7 ms over 20 samples on an idle process, a 1.29x spread before any
 * HTTP or Postgres is involved, and the whole login request ranged 19.3-74.4 ms sample to sample
 * inside one run. A 15 % bound is inside that noise by construction. What the control actually
 * claims is narrower and fully observable: **an unknown account performs the same Argon2id
 * verification as a wrong password**, because `AuthService.login()` awaits a real `DUMMY_HASH`
 * instead of returning early (`apps/api/src/lib/auth.ts`).
 *
 * So the primary assertions here are structural and deterministic: the verification is *called*,
 * exactly once, with the submitted password, against a hash carrying the same cost parameters
 * (m=19456, t=2, p=1) as the stored one. `@node-rs/argon2`'s `verify` is wrapped, not replaced: the
 * real native verification still runs, so the request costs what it costs.
 *
 * One clock assertion survives, as a floor rather than a band: the request must spend real hashing
 * time, which a skipped verification cannot. It is one-sided, so a loaded host (durations only go
 * up) cannot fail it — but the first version compared against an absolute 8 ms and a CI runner
 * with faster argon2id measured a verified median of 7.27 ms (2026-12-10), which no absolute
 * number survives. It now compares the unknown-account median against the wrong-password median
 * **measured in the same run, interleaved**, so the hardware cancels out: a skipped verification
 * lands near 0.17 of the hashing path, well under the 0.5 the case asserts, while both paths moving
 * together with load cannot fail it. The numbers and the margin are in the case itself.
 */
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { call, createHarness, type Harness } from '../helpers.js';

/**
 * Every `verify()` the process performs, in order. `vi.hoisted` because the mock factory runs when
 * `apps/api/src/lib/auth.ts` is first imported, which is before this file's body.
 */
const argon = vi.hoisted(() => ({ verifications: [] as { hash: string; password: string }[] }));

vi.mock('@node-rs/argon2', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@node-rs/argon2')>();
  return {
    ...actual,
    verify: (hash: string, password: string) => {
      argon.verifications.push({ hash, password });
      return actual.verify(hash, password);
    },
  };
});

interface ErrorBody {
  error: { code: string; message: string };
}

const PASSWORD = 'wrong-password-for-every-attempt';
const UNKNOWN = 'nobody@example.invalid';
/** `$argon2id$v=19$m=19456,t=2,p=1$<salt>$<hash>` — the parameters `hashPassword()` writes. */
const ARGON2ID_PARAMS = /\$argon2id\$v=19\$m=19456,t=2,p=1\$/;

let h: Harness;

async function failedLogin(email: string, password: string): Promise<ErrorBody['error']> {
  const response = await call<ErrorBody>(h.baseUrl, 'POST', '/auth/login', {
    body: { email, password, platform: 'cli' },
  });
  expect(response.status).toBe(401);
  return response.body.error;
}

/** Five failures per 15 min per IP would otherwise turn the sixth sample into a 429. */
async function clearFailures(): Promise<void> {
  await h.sql`DELETE FROM login_failures`;
}

/** Runs one login and returns the verifications it made plus how long it took. */
async function attempt(
  email: string,
  password: string,
): Promise<{ calls: { hash: string; password: string }[]; durationMs: number }> {
  await clearFailures();
  argon.verifications.length = 0;
  const started = performance.now();
  const error = await failedLogin(email, password);
  const durationMs = performance.now() - started;
  expect(error.code).toBe('invalid_credentials');
  return { calls: [...argon.verifications], durationMs };
}

function median(values: number[]): number {
  const sorted = [...values].sort((a, b) => a - b);
  const middle = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 1
    ? sorted[middle]!
    : (sorted[middle - 1]! + sorted[middle]!) / 2;
}

function parametersOf(hash: string): string {
  const match = ARGON2ID_PARAMS.exec(hash);
  if (!match) throw new Error(`not an argon2id hash with the documented parameters: ${hash}`);
  return match[0];
}

beforeAll(async () => {
  h = await createHarness();
  await clearFailures();
});

afterAll(async () => {
  await h.close();
});

describe('SEC-27 unknown-account verification', () => {
  it('SEC-27 verifies a real Argon2id hash for an unknown account instead of returning early', async () => {
    const unknown = await attempt(UNKNOWN, PASSWORD);

    // Not skipped: exactly one native verification ran, with the submitted password.
    expect(unknown.calls).toHaveLength(1);
    expect(unknown.calls[0]!.password).toBe(PASSWORD);
    expect(unknown.calls[0]!.hash).toMatch(ARGON2ID_PARAMS);

    // And the same request on a real account with a wrong password also verifies exactly once.
    const wrong = await attempt(h.config.ADMIN_EMAIL, PASSWORD);
    expect(wrong.calls).toHaveLength(1);
    expect(wrong.calls[0]!.password).toBe(PASSWORD);

    // Same function, same cost parameters: the two paths are indistinguishable by work done.
    expect(parametersOf(unknown.calls[0]!.hash)).toBe(parametersOf(wrong.calls[0]!.hash));

    // It is a real hash of a random secret, not the stored one copied: different salts.
    expect(unknown.calls[0]!.hash).not.toBe(wrong.calls[0]!.hash);
    const stored = await h.sql<{ password_hash: string }[]>`
      SELECT password_hash FROM users WHERE email = ${h.config.ADMIN_EMAIL.toLowerCase()}
    `;
    expect(unknown.calls[0]!.hash).not.toBe(stored[0]!.password_hash);
  });

  it('SEC-27 records the same failure row on both paths', async () => {
    await attempt(UNKNOWN, PASSWORD);
    const unknownRows = await h.sql<{ count: number }[]>`
      SELECT count(*)::int AS count FROM login_failures
    `;
    expect(unknownRows[0]!.count).toBe(1);
    await attempt(h.config.ADMIN_EMAIL, PASSWORD);
    const wrongRows = await h.sql<{ count: number }[]>`
      SELECT count(*)::int AS count FROM login_failures
    `;
    expect(wrongRows[0]!.count).toBe(1);
  });

  it('SEC-27 spends real hashing time on an unknown account', async () => {
    // Warm-up, discarded: the first Argon2id call in a process pays for lazy native initialisation.
    await attempt(UNKNOWN, PASSWORD);
    await attempt(h.config.ADMIN_EMAIL, PASSWORD);

    // Interleaved, and compared as a ratio between the two hashing paths, so a fast or a loaded
    // host moves both medians instead of one side of an absolute threshold.
    const unknown: number[] = [];
    const known: number[] = [];
    for (let sample = 0; sample < 5; sample += 1) {
      unknown.push((await attempt(UNKNOWN, PASSWORD)).durationMs);
      known.push((await attempt(h.config.ADMIN_EMAIL, PASSWORD)).durationMs);
    }
    const unknownMedian = median(unknown);
    const knownMedian = median(known);

    // The regression this guards against (`DUMMY_HASH` replaced by an early return) makes the
    // unknown path one indexed SELECT: measured on this host 2026-12-07 at a 3.5 ms median against
    // 19.6–37.7 ms for the verified path, i.e. 0.09–0.18 of it. Both real paths hash, so their
    // medians differ by a fraction of each other, far above the 0.5 floor; the CI runner's faster
    // argon2id (7.27 ms verified, 2026-12-10) leaves the ratio untouched.
    //
    // This cannot pass if both paths skip hashing: the structural cases above assert that exactly
    // one native verification with the documented cost parameters runs on each.
    expect(unknownMedian).toBeGreaterThan(knownMedian * 0.5);
  });
});
