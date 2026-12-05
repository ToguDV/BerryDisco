import type { FastifyInstance } from 'fastify';
import { loginRequestSchema, logoutRequestSchema, refreshRequestSchema } from '@berrydisco/contracts';
import type { AppContext } from '../context.js';
import { clientIp, consume, parseAuthBody, requireAuth } from '../context.js';
import { mapUser } from '../lib/auth.js';
import { errors } from '../lib/errors.js';

function noStore(reply: import('fastify').FastifyReply): void {
  reply.header('cache-control', 'no-store');
  reply.header('pragma', 'no-cache');
}

export function registerAuthRoutes(app: FastifyInstance, ctx: AppContext): void {
  app.post('/auth/login', { config: { public: true } }, async (request, reply) => {
    noStore(reply);
    const ip = clientIp(request);
    consume(ctx, `login-ip:${ip}`, 30, 60);
    const body = parseAuthBody(loginRequestSchema, request.body);
    const tokens = await ctx.auth.login(
      body.email,
      body.password,
      {
        deviceId: body.deviceId ?? null,
        deviceName: body.deviceName ?? null,
        platform: body.platform ?? 'unknown',
        userAgent: request.headers['user-agent'] ?? null,
      },
      ip,
    );
    return reply.code(200).send(tokens);
  });

  app.post('/auth/refresh', { config: { public: true } }, async (request, reply) => {
    noStore(reply);
    const ip = clientIp(request);
    consume(ctx, `refresh-ip:${ip}`, 120, 3600);
    const body = parseAuthBody(refreshRequestSchema, request.body);
    const tokens = await ctx.auth.refresh(body.refreshToken);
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
