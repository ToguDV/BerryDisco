import type { FastifyInstance } from 'fastify';
import {
  loginRequestSchema,
  logoutRequestSchema,
  refreshRequestSchema,
  type LogEvent,
} from '@berrydisco/contracts';
import type { AppContext } from '../context.js';
import { clientIp, consume, parseAuthBody, requireAuth } from '../context.js';
import { mapUser } from '../lib/auth.js';
import { ApiError, errors } from '../lib/errors.js';

function noStore(reply: import('fastify').FastifyReply): void {
  reply.header('cache-control', 'no-store');
  reply.header('pragma', 'no-cache');
}

export function registerAuthRoutes(app: FastifyInstance, ctx: AppContext): void {
  app.post('/auth/login', { config: { public: true } }, async (request, reply) => {
    noStore(reply);
    const ip = clientIp(request);
    const userAgent = request.headers['user-agent'] ?? null;
    try {
      consume(ctx, `login-ip:${ip}`, 30, 60);
      const body = parseAuthBody(loginRequestSchema, request.body);
      const tokens = await ctx.auth.login(
        body.email,
        body.password,
        {
          deviceId: body.deviceId ?? null,
          deviceName: body.deviceName ?? null,
          platform: body.platform ?? 'unknown',
          userAgent,
        },
        ip,
      );
      request.log.info(
        {
          event: 'auth.login.succeeded' satisfies LogEvent,
          deviceId: body.deviceId ?? null,
          platform: body.platform ?? 'unknown',
          ip,
        },
        'auth.login.succeeded',
      );
      return reply.code(200).send(tokens);
    } catch (error) {
      // OBSERVABILITY §3: a failed login logs why and where, never the email or password.
      if (
        error instanceof ApiError &&
        (error.code === 'invalid_credentials' || error.code === 'rate_limited')
      ) {
        request.log.warn(
          {
            event: 'auth.login.failed' satisfies LogEvent,
            reason: error.code,
            ip,
            userAgent,
          },
          'auth.login.failed',
        );
      }
      throw error;
    }
  });

  app.post('/auth/refresh', { config: { public: true } }, async (request, reply) => {
    noStore(reply);
    const body = parseAuthBody(refreshRequestSchema, request.body);
    // SECURITY §5.3 and API §11: 60/h per token family. A token that matches no row has no
    // family to charge, so it spends a per-IP bucket with the same budget instead — a
    // guessing loop still meets a limit, and a real family is unaffected by other clients.
    const familyId = await ctx.auth.familyIdForRefreshToken(body.refreshToken);
    consume(
      ctx,
      familyId ? `refresh-family:${familyId}` : `refresh-unknown:${clientIp(request)}`,
      60,
      3600,
    );
    const tokens = await ctx.auth.refresh(body.refreshToken, request.log);
    return reply.code(200).send(tokens);
  });

  app.post('/auth/logout', async (request, reply) => {
    noStore(reply);
    requireAuth(request);
    const body = parseAuthBody(logoutRequestSchema, request.body);
    if (!body.refreshToken && !body.allDevices) {
      throw errors.invalidRequest('Provide refreshToken or set allDevices to true.', {
        reason: 'logout_target_missing',
      });
    }
    await ctx.auth.logout(request.auth!.userId, body.refreshToken, body.allDevices === true);
    return reply.code(204).send();
  });

  app.get('/auth/me', async (request, reply) => {
    noStore(reply);
    requireAuth(request);
    const user = await ctx.auth.userById(request.auth!.userId);
    if (!user) throw errors.unauthorized();
    return reply.code(200).send(mapUser(user));
  });
}
