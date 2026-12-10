import type { ApiClient } from '@/api/client';
import type { components } from '@/api/schema.g';
import { apiConfig } from '@/core/config/apiConfig';
import { api } from '@/core/services';
import { deviceIdentity } from '@/core/storage/deviceIdentity';
import type { Track } from '@/features/library/domain/entities';

import { resumePositionFrom, type ResumeRow } from '../domain/resume';

type WirePlaybackResume = components['schemas']['PlaybackResumeList'];

/**
 * `GET /server/playback?trackId=…`, the one read behind the resume offer (API.md §8.5).
 *
 * It asks for a single track and a small `limit` because the player only ever needs the newest
 * position per device for the row it is about to start: asking for the whole library's history
 * would be a list request on the play path.
 */
export type ResumeRepository = {
  /** Where another device stopped in `track`, or null when no other device has played it. */
  resumePointFor(track: Track): Promise<number | null>;
};

export type ResumeRepositoryOptions = {
  /** Overrides the per-install device id; tests inject it so the filter is data. */
  selfDeviceId?: () => Promise<string>;
};

export class PlaybackResumeRepository implements ResumeRepository {
  private readonly selfDeviceId: () => Promise<string>;

  constructor(
    private readonly apiClient: ApiClient = api,
    options: ResumeRepositoryOptions = {},
  ) {
    this.selfDeviceId = options.selfDeviceId ?? (() => deviceIdentity());
  }

  async resumePointFor(track: Track): Promise<number | null> {
    const response = await this.apiClient.request<WirePlaybackResume>('/server/playback', {
      query: { trackId: track.id, limit: apiConfig.resumePageSize },
    });
    const rows: ResumeRow[] = (response.items ?? []).map((item) => ({
      deviceId: item.deviceId,
      trackId: item.trackId,
      positionMs: item.positionMs,
      completed: item.completed,
      receivedAt: item.receivedAt,
      source: item.source,
    }));
    const self = await this.selfDeviceId();
    return resumePositionFrom(rows, { selfDeviceId: self, trackId: track.id });
  }
}

export const resumeRepository: ResumeRepository = new PlaybackResumeRepository(api);
