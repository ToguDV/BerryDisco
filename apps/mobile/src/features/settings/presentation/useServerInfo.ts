/**
 * `GET /server/info` as the settings screen consumes it: data, and whether a first answer is
 * still outstanding.
 *
 * There is deliberately no `failure` here. The screen shows the origin and, when the read
 * succeeds, one data line; a failure is an absent line, never a banner or a retry (`DESIGN.md`
 * §4 screen 17). A refetch that fails after a success therefore keeps the last-known values,
 * which is what TanStack does when `data` is already cached.
 */

import { useQuery } from '@tanstack/react-query';

import type { ApiFailure } from '@/core/errors/apiFailure';
import {
  serverInfoRepository,
  type ServerInfoRepository,
} from '../data/serverInfoRepository';
import type { ServerDescription } from '../domain/serverDescription';
import { serverInfoKey } from './queryKeys';

export type ServerInfoQuery = {
  data: ServerDescription | undefined;
  loading: boolean;
};

export function useServerInfo(
  origin: string | null,
  repository: ServerInfoRepository = serverInfoRepository,
): ServerInfoQuery {
  const query = useQuery<ServerDescription, ApiFailure>({
    queryKey: serverInfoKey(origin),
    queryFn: () => repository.read(),
    // Nothing to ask when no server is connected: "Not connected" is the whole row.
    enabled: origin !== null,
  });
  return { data: query.data, loading: origin !== null && query.isPending };
}
