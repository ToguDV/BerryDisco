import 'fastify';
import type { AccessClaims } from './lib/auth.js';

export interface RouteRecord {
  method: string;
  url: string;
}

declare module 'fastify' {
  interface FastifyRequest {
    auth?: AccessClaims;
  }

  interface FastifyInstance {
    berryRoutes: RouteRecord[];
  }
}
