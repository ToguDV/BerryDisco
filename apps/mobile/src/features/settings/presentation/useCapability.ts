/**
 * `GET /server/info` reduced to one capability question.
 *
 * The route calls this hook and passes the value down, so the screen renders from a prop and the
 * screen test does not need an auth store or a query client for the gate. A read that fails after
 * a success keeps the last-known capabilities (TanStack), which is the right behaviour for a
 * server that went away in a tunnel: the feature stays available and its own failure surfaces.
 */

import type { CapabilityGate, GatedCapability } from '@/core/capabilities';
import { useAuth } from '@/core/services';

import { hasCapability } from '../domain/serverDescription';
import { serverInfoRepository, type ServerInfoRepository } from '../data/serverInfoRepository';
import { useServerInfo } from './useServerInfo';

export function useCapability(
  capability: GatedCapability,
  repository: ServerInfoRepository = serverInfoRepository,
): CapabilityGate {
  const origin = useAuth((state) => state.server);
  const info = useServerInfo(origin, repository);
  return { available: hasCapability(info.data, capability), loading: info.loading };
}
