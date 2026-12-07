/**
 * `GET /server/info` for the settings surface.
 *
 * The Flutter client read this through the auth repository's `serverDescription()`; the port
 * keeps it in the settings feature because the settings screen is its only consumer, and the
 * desktop upload path reads the same endpoint for `limits`.
 *
 * One rule from the Flutter screen survives: **a failed read is silence, not a banner.** The row
 * keeps the title (the origin) and drops the secondary line; `DESIGN.md` §4 screen 17 says the
 * values are last-known, and there is no retry affordance because the next mount refetches.
 */

import type { ApiClient } from '@/api/client';
import type { components } from '@/api/schema.g';
import { api } from '@/core/services';

import type { ServerDescription } from '../domain/serverDescription';

type WireServerInfo = components['schemas']['ServerInfo'];

export type ServerInfoRepository = {
  read(): Promise<ServerDescription>;
};

export class ApiServerInfoRepository implements ServerInfoRepository {
  constructor(private readonly api: ApiClient) {}

  async read(): Promise<ServerDescription> {
    const info = await this.api.request<WireServerInfo>('/server/info');
    return {
      name: info.name,
      version: info.version,
      apiVersion: info.apiVersion,
      capabilities: [...info.capabilities],
    };
  }
}

/** The app's instance; tests inject their own into the screen. */
export const serverInfoRepository: ServerInfoRepository = new ApiServerInfoRepository(api);
