/**
 * Shared helpers for the security suite (TESTING §4).
 *
 * Nothing here weakens a case: the helpers only build hostile inputs (forged
 * tokens, traversal names, symlinks) or read state back out of the database and
 * the filesystem so a case can assert on it.
 */
import { readdir, stat } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { join } from 'node:path';
import { SignJWT } from 'jose';
import { JWT_AUDIENCE } from '@berrydisco/contracts';
import type { Harness } from '../helpers.js';

export const AUDIENCE = JWT_AUDIENCE;

export async function ownerId(h: Harness): Promise<string> {
  const rows = await h.sql<{ id: string }[]>`SELECT id FROM users ORDER BY created_at LIMIT 1`;
  if (!rows[0]) throw new Error('the harness did not seed the owner');
  return rows[0].id;
}

export async function familyIdFor(h: Harness): Promise<string> {
  const rows = await h.sql<{ family_id: string }[]>`
    SELECT family_id FROM refresh_tokens ORDER BY created_at DESC LIMIT 1
  `;
  if (!rows[0]) throw new Error('no refresh token family exists');
  return rows[0].family_id;
}

/** The family a given refresh token belongs to, looked up by its hash. */
export async function familyOf(h: Harness, refreshToken: string): Promise<string> {
  const hash = createHash('sha256').update(refreshToken).digest('hex');
  const rows = await h.sql<{ family_id: string }[]>`
    SELECT family_id FROM refresh_tokens WHERE token_hash = ${hash}
  `;
  if (!rows[0]) throw new Error('the refresh token is not stored');
  return rows[0].family_id;
}

/** Live (unrevoked) refresh tokens in one family. */
export async function liveTokensInFamily(h: Harness, familyId: string): Promise<number> {
  const rows = await h.sql<{ live: number }[]>`
    SELECT count(*) FILTER (WHERE revoked_at IS NULL)::int AS live
    FROM refresh_tokens WHERE family_id = ${familyId}
  `;
  return rows[0]?.live ?? 0;
}

export interface AccessTokenOptions {
  userId?: string;
  sid?: string;
  aud?: string | null;
  secret?: string;
  alg?: 'HS256' | 'HS512';
  expSecondsFromNow?: number;
  issuedSecondsAgo?: number;
  typ?: string;
}

/** Builds an access token with any claim or key an attacker controls. */
export async function mintAccessToken(
  h: Harness,
  options: AccessTokenOptions = {},
): Promise<string> {
  const userId = options.userId ?? (await ownerId(h));
  const sid = options.sid ?? (await familyIdFor(h));
  const now = Math.floor(Date.now() / 1000);
  const iat = now - (options.issuedSecondsAgo ?? 0);
  const exp = now + (options.expSecondsFromNow ?? 900);
  const secret = new TextEncoder().encode(options.secret ?? h.config.JWT_SECRET);

  const jwt = new SignJWT({ sid, jti: '00000000-0000-4000-8000-000000000000' })
    .setProtectedHeader({ alg: options.alg ?? 'HS256', typ: options.typ ?? 'JWT' })
    .setSubject(userId)
    .setIssuedAt(iat)
    .setExpirationTime(exp);
  if (options.aud !== null) jwt.setAudience(options.aud ?? AUDIENCE);
  return jwt.sign(secret);
}

function b64url(value: unknown): string {
  return Buffer.from(JSON.stringify(value)).toString('base64url');
}

/** `alg: none` with a valid claim set and an empty signature. */
export function unsignedToken(claims: Record<string, unknown>): string {
  return `${b64url({ alg: 'none', typ: 'JWT' })}.${b64url(claims)}.`;
}

/** Keeps the header and the signature, swaps the payload: a classing tampering attempt. */
export function replacePayload(token: string, mutate: (payload: Record<string, unknown>) => void): string {
  const [header, payload, signature] = token.split('.');
  if (!header || !payload || signature === undefined) throw new Error('not a JWT');
  const decoded = JSON.parse(Buffer.from(payload, 'base64url').toString('utf8')) as Record<
    string,
    unknown
  >;
  mutate(decoded);
  return `${header}.${b64url(decoded)}.${signature}`;
}

export interface CapturedLogs {
  stream: { write: (chunk: string) => void };
  text: () => string;
  flush: () => Promise<void>;
}

/** SEC-25/SEC-26: the real pino output, in order, for assertion. */
export function captureLogs(): CapturedLogs {
  let buffer = '';
  return {
    stream: {
      write(chunk: string) {
        buffer += chunk;
      },
    },
    text: () => buffer,
    // pino writes synchronously into a plain stream object; the barrier only
    // gives any deferred `setImmediate` log a chance to land.
    flush: () => new Promise((resolvePromise) => setImmediate(resolvePromise)),
  };
}

/** Every regular file under `root`, as paths relative to it. */
export async function walk(root: string): Promise<string[]> {
  const out: string[] = [];
  async function visit(directory: string, prefix: string): Promise<void> {
    let entries;
    try {
      entries = await readdir(directory, { withFileTypes: true });
    } catch {
      return;
    }
    for (const entry of entries) {
      const relative = prefix ? `${prefix}/${entry.name}` : entry.name;
      const absolute = join(directory, entry.name);
      const info = await stat(absolute);
      if (info.isDirectory()) await visit(absolute, relative);
      else out.push(relative);
    }
  }
  await visit(root, '');
  return out.sort();
}
