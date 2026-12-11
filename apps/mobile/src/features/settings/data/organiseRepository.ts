/**
 * The mobile organise surface (Settings → Library): the same two operations the desktop
 * Organise page uses — `GET /library/organise/plan` (dry run, moves nothing) then
 * `POST /library/organise/apply` with `{confirm: true}` behind a dialog. The server
 * recomputes the plan inside the worker; this client never invents destinations.
 */

import type { ApiClient } from '@/api/client';
import type { components } from '@/api/schema.g';
import { api } from '@/core/services';

type WirePlan = components['schemas']['OrganisePlan'];

export type OrganiseRepository = {
  plan(): Promise<{ moves: number; unchanged: number; collisions: number }>;
  apply(): Promise<void>;
};

export class ApiOrganiseRepository implements OrganiseRepository {
  constructor(private readonly client: ApiClient) {}

  async plan(): Promise<{ moves: number; unchanged: number; collisions: number }> {
    const wire = await this.client.request<WirePlan>('/library/organise/plan?limit=100');
    return {
      moves: wire.summary.moves,
      unchanged: wire.summary.unchanged,
      collisions: wire.summary.collisions,
    };
  }

  async apply(): Promise<void> {
    await this.client.request('/library/organise/apply', {
      method: 'POST',
      body: { confirm: true },
    });
  }
}

/** The app's instance; tests inject their own into the screen. */
export const organiseRepository: OrganiseRepository = new ApiOrganiseRepository(api);
