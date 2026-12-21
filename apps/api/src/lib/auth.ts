import { createHash, randomBytes, randomUUID } from 'node:crypto';
import { jwtVerify, SignJWT } from 'jose';
import type { AuthTokens, LogEvent, User } from '@berrydisco/contracts';
import { JWT_AUDIENCE } from '@berrydisco/contracts';
import type { Sql, Tx, SqlFragment } from '@berrydisco/db';
import { uuidv7 } from '@berrydisco/db';
import { hashPassword, needsRehash, verifyPassword } from '@berrydisco/auth';
import type { AppConfig } from '../config.js';
import { errors } from './errors.js';
import { addSeconds, iso, requiredIso } from './time.js';

/**
 * The password policy, the Argon2id parameters and the single-user bootstrap live in
 * `@berrydisco/auth`; `packages/test-utils` needs the bootstrap and must not import from an
 * application (AGENTS.md §5: packages are libraries, apps compose them). Re-exported here because
 * the boot path, the CLI and the session code below all speak these names.
 */
export {
  ensureAdminUser,
  hashPassword,
  needsRehash,
  validatePasswordPolicy,
  verifyPassword,
} from '@berrydisco/auth';

export interface UserRow {
  id: string;
  email: string;
  display_name: string;
  password_hash: string;
  password_changed_at: Date;
  created_at: Date;
  last_login_at: Date | null;
}

export interface DeviceMeta {
  deviceId?: string | null;
  deviceName?: string | null;
  platform?: string | null;
  userAgent?: string | null;
}

export interface AccessClaims {
  userId: string;
  sid: string;
  jti: string;
}

/**
 * Explicit column lists (AGENTS.md §5). `SELECT *` also meant a new column on `users` or
 * `refresh_tokens` silently changed what the auth service selected, including into log lines that
 * carry row objects.
 */
const selectUser = (sql: Sql | Tx): SqlFragment => sql`
  id, email, display_name, password_hash, password_changed_at, created_at, last_login_at
`;

const selectRefreshToken = (sql: Sql | Tx): SqlFragment => sql`
  id, family_id, user_id, token_hash, device_id, device_name, platform, user_agent,
  expires_at, revoked_at, rotated_from
`;

export function mapUser(row: UserRow): User {
  return {
    id: row.id,
    email: row.email,
    displayName: row.display_name,
    createdAt: requiredIso(row.created_at),
    lastLoginAt: iso(row.last_login_at),
  };
}

export function loginEmailHash(email: string, secret: string): string {
  return createHash('sha256').update(`${email.toLowerCase()}:${secret}`).digest('hex');
}

export function hashRefreshToken(token: string): string {
  return createHash('sha256').update(token).digest('hex');
}

export function newRefreshToken(): string {
  return randomBytes(32).toString('base64url');
}

interface RefreshRow {
  id: string;
  family_id: string;
  user_id: string;
  token_hash: string;
  device_id: string | null;
  device_name: string | null;
  platform: string;
  user_agent: string | null;
  expires_at: Date;
  revoked_at: Date | null;
  rotated_from: string | null;
}

export class AuthService {
  private readonly secret: Uint8Array;
  private readonly dummyHashPromise: Promise<string>;

  constructor(
    private readonly sql: Sql,
    private readonly config: AppConfig,
  ) {
    this.secret = new TextEncoder().encode(config.JWT_SECRET);
    // Constant-ish time for an unknown account: verify against a real hash.
    this.dummyHashPromise = hashPassword(randomBytes(24).toString('base64url'));
  }

  private emailHash(email: string): string {
    return loginEmailHash(email, this.config.JWT_SECRET);
  }

  async assertLoginAllowed(ip: string, email: string): Promise<void> {
    const emailHash = this.emailHash(email);
    const rows = await this.sql<{ count: string; last: Date | null }[]>`
      SELECT count(*)::text AS count, max(attempted_at) AS last
      FROM login_failures
      WHERE (ip = ${ip} OR email_hash = ${emailHash})
        AND attempted_at > now() - interval '24 hours'
    `;
    const count = Number(rows[0]?.count ?? 0);
    if (count < 5) return;

    const windowSeconds = count >= 10 ? 3600 : 900;
    const last = rows[0]?.last ? new Date(rows[0].last).getTime() : Date.now();
    const remaining = Math.ceil((last + windowSeconds * 1000 - Date.now()) / 1000);
    if (remaining > 0) throw errors.rateLimited(remaining);
  }

  async recordLoginFailure(ip: string, email: string): Promise<void> {
    await this.sql`
      INSERT INTO login_failures (id, ip, email_hash, email)
      VALUES (${uuidv7()}, ${ip}, ${this.emailHash(email)}, ${email.toLowerCase()})
    `;
  }

  async clearLoginFailures(email: string): Promise<void> {
    await this.sql`DELETE FROM login_failures WHERE email_hash = ${this.emailHash(email)}`;
  }

  async login(
    email: string,
    password: string,
    meta: DeviceMeta,
    ip: string,
  ): Promise<AuthTokens> {
    const normalised = email.toLowerCase();
    await this.assertLoginAllowed(ip, normalised);

    const rows = await this.sql<UserRow[]>`
      SELECT ${selectUser(this.sql)} FROM users WHERE email = ${normalised} LIMIT 1
    `;
    const user = rows[0];
    const dummy = await this.dummyHashPromise;
    const ok = user
      ? await verifyPassword(user.password_hash, password)
      : await verifyPassword(dummy, password);

    if (!user || !ok) {
      await this.recordLoginFailure(ip, normalised);
      throw errors.invalidCredentials();
    }

    await this.clearLoginFailures(normalised);

    let passwordHash = user.password_hash;
    if (needsRehash(passwordHash)) {
      passwordHash = await hashPassword(password);
      await this.sql`UPDATE users SET password_hash = ${passwordHash} WHERE id = ${user.id}`;
    }

    await this.sql`UPDATE users SET last_login_at = now() WHERE id = ${user.id}`;

    const familyId = uuidv7();
    const refreshToken = newRefreshToken();
    const expiresAt = addSeconds(new Date(), this.config.REFRESH_TOKEN_TTL_SECONDS);
    await this.sql`
      INSERT INTO refresh_tokens
        (id, family_id, user_id, token_hash, device_id, device_name, platform, user_agent, expires_at)
      VALUES (
        ${familyId}, ${familyId}, ${user.id}, ${hashRefreshToken(refreshToken)},
        ${meta.deviceId ?? null}, ${meta.deviceName ?? null}, ${meta.platform ?? 'unknown'},
        ${meta.userAgent ?? null}, ${expiresAt}
      )
    `;

    const fresh = await this.sql<UserRow[]>`
      SELECT ${selectUser(this.sql)} FROM users WHERE id = ${user.id}
    `;
    return this.tokenPair(fresh[0]!, familyId, refreshToken);
  }

  /**
   * The token family a refresh token belongs to, or null when no row matches. The refresh
   * route keys its 60/h bucket on this (SECURITY §5.3) before spending the attempt, which is
   * why it is a separate read outside the rotation transaction.
   */
  async familyIdForRefreshToken(refreshToken: string): Promise<string | null> {
    const rows = await this.sql<{ family_id: string }[]>`
      SELECT family_id FROM refresh_tokens WHERE token_hash = ${hashRefreshToken(refreshToken)} LIMIT 1
    `;
    return rows[0]?.family_id ?? null;
  }

  async refresh(
    refreshToken: string,
    log?: { warn: (obj: object, msg?: string) => void },
  ): Promise<AuthTokens> {
    const tokenHash = hashRefreshToken(refreshToken);

    // Family revocation must commit even though the request itself fails; a
    // thrown error inside `sql.begin` would roll the revocation back.
    const outcome = await this.sql.begin(async (tx) => {
      const rows = await tx<RefreshRow[]>`
        SELECT ${selectRefreshToken(tx)} FROM refresh_tokens WHERE token_hash = ${tokenHash} FOR UPDATE
      `;
      const row = rows[0];
      if (!row) return { kind: 'invalid' as const };

      const logReuse = (): void => {
        log?.warn(
          {
            event: 'auth.token.reused' satisfies LogEvent,
            deviceId: row.device_id,
            familyId: row.family_id,
          },
          'auth.token.reused',
        );
      };

      if (row.revoked_at) {
        const child = await tx<{ id: string }[]>`
          SELECT id FROM refresh_tokens WHERE rotated_from = ${row.id} LIMIT 1
        `;
        if (child[0]) {
          await this.revokeFamily(tx, row.family_id);
          logReuse();
        }
        return { kind: 'invalid' as const };
      }
      if (new Date(row.expires_at).getTime() <= Date.now()) {
        return { kind: 'invalid' as const };
      }

      const updated = await tx<{ id: string }[]>`
        UPDATE refresh_tokens SET revoked_at = now()
        WHERE id = ${row.id} AND revoked_at IS NULL
        RETURNING id
      `;
      if (updated.length === 0) {
        await this.revokeFamily(tx, row.family_id);
        logReuse();
        return { kind: 'invalid' as const };
      }

      const rootRows = await tx<{ expires_at: Date }[]>`
        SELECT expires_at FROM refresh_tokens WHERE id = ${row.family_id}
      `;
      const rootExpiry = rootRows[0]
        ? new Date(rootRows[0].expires_at).getTime()
        : Date.now() + this.config.REFRESH_TOKEN_TTL_SECONDS * 1000;
      const expiresAt = new Date(
        Math.min(Date.now() + this.config.REFRESH_TOKEN_TTL_SECONDS * 1000, rootExpiry),
      );

      const nextToken = newRefreshToken();
      await tx`
        INSERT INTO refresh_tokens
          (id, family_id, user_id, token_hash, device_id, device_name, platform, user_agent,
           expires_at, rotated_from)
        VALUES (
          ${uuidv7()}, ${row.family_id}, ${row.user_id}, ${hashRefreshToken(nextToken)},
          ${row.device_id}, ${row.device_name}, ${row.platform}, ${row.user_agent},
          ${expiresAt}, ${row.id}
        )
      `;

      const users = await tx<UserRow[]>`
        SELECT ${selectUser(tx)} FROM users WHERE id = ${row.user_id}
      `;
      if (!users[0]) return { kind: 'invalid' as const };
      return { kind: 'ok' as const, tokens: await this.tokenPair(users[0], row.family_id, nextToken) };
    });

    if (outcome.kind === 'invalid') throw errors.invalidGrant();
    return outcome.tokens;
  }

  async logout(userId: string, refreshToken: string | undefined, allDevices: boolean): Promise<void> {
    if (allDevices) {
      await this.sql`
        UPDATE refresh_tokens SET revoked_at = now()
        WHERE user_id = ${userId} AND revoked_at IS NULL
      `;
      return;
    }
    if (refreshToken) {
      await this.sql`
        UPDATE refresh_tokens SET revoked_at = now()
        WHERE user_id = ${userId} AND token_hash = ${hashRefreshToken(refreshToken)}
          AND revoked_at IS NULL
      `;
    }
  }

  async userById(userId: string): Promise<UserRow | null> {
    const rows = await this.sql<UserRow[]>`
      SELECT ${selectUser(this.sql)} FROM users WHERE id = ${userId} LIMIT 1
    `;
    return rows[0] ?? null;
  }

  async signAccessToken(userId: string, sid: string): Promise<string> {
    const now = Math.floor(Date.now() / 1000);
    return new SignJWT({ sid, jti: randomUUID() })
      .setProtectedHeader({ alg: 'HS256', typ: 'JWT' })
      .setSubject(userId)
      .setAudience(JWT_AUDIENCE)
      .setIssuedAt(now)
      .setExpirationTime(now + this.config.ACCESS_TOKEN_TTL_SECONDS)
      .sign(this.secret);
  }

  async verifyAccessToken(token: string): Promise<AccessClaims> {
    try {
      const { payload } = await jwtVerify(token, this.secret, {
        algorithms: ['HS256'],
        audience: JWT_AUDIENCE,
        clockTolerance: 60,
        maxTokenAge: '16m',
      });
      if (!payload.sub || typeof payload.sid !== 'string') throw errors.unauthorized();
      return {
        userId: payload.sub,
        sid: payload.sid,
        jti: typeof payload.jti === 'string' ? payload.jti : '',
      };
    } catch (error) {
      if (error instanceof Error && 'code' in error && error.code === 'ERR_JWT_EXPIRED') {
        throw errors.tokenExpired();
      }
      throw errors.unauthorized();
    }
  }

  private async tokenPair(user: UserRow, sid: string, refreshToken: string): Promise<AuthTokens> {
    return {
      accessToken: await this.signAccessToken(user.id, sid),
      tokenType: 'Bearer',
      expiresIn: this.config.ACCESS_TOKEN_TTL_SECONDS,
      refreshToken,
      refreshExpiresIn: this.config.REFRESH_TOKEN_TTL_SECONDS,
      user: mapUser(user),
    };
  }

  private async revokeFamily(tx: Tx, familyId: string): Promise<void> {
    await tx`
      UPDATE refresh_tokens SET revoked_at = now()
      WHERE family_id = ${familyId} AND revoked_at IS NULL
    `;
  }
}

export async function createAuthService(sql: Sql, config: AppConfig): Promise<AuthService> {
  return new AuthService(sql, config);
}
