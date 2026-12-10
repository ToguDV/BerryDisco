/**
 * Bytes from `GET /tracks/{id}/download` into the app's document directory.
 *
 * The route answers the same bytes as `/stream` with `Content-Disposition: attachment`
 * (`API.md` §8), so a download is one authenticated request the shared client already knows how
 * to refresh — no second HTTP path and no token in a URL.
 *
 * Files live under `downloads/{trackId}.{ext}`, not in the cache directory: the platform may
 * evict a cache at any time, and an explicit download is a promise the OS must not break. The
 * extension comes from the track's container, so the player's decoder sees the name it expects.
 */

import { Directory, File, Paths } from 'expo-file-system';

import type { ApiClient } from '@/api/client';
import { api } from '@/core/services';
import type { DownloadTransport } from '../domain/downloadPorts';
import type { DownloadMetadata } from '../domain/downloadTask';

const FOLDER = 'downloads';

/** The container-to-extension mapping the download route's filename uses (`API.md` §8). */
export function downloadExtension(container: string): string {
  if (container === 'mp4') return 'm4a';
  if (container === 'unknown' || container.length === 0) return 'bin';
  return container.replace(/[^a-z0-9]/gi, '') || 'bin';
}

export class ApiDownloadTransport implements DownloadTransport {
  constructor(private readonly apiClient: ApiClient = api) {}

  async fetch(target: DownloadMetadata): Promise<{ localUri: string; sizeBytes: number }> {
    const bytes = await this.apiClient.bytes(`/tracks/${target.trackId}/download`);
    if (!bytes) throw notFound();
    const directory = new Directory(Paths.document, FOLDER);
    if (!directory.exists) directory.create({ intermediates: true, idempotent: true });
    const file = new File(directory, `${target.trackId}.${downloadExtension(target.container)}`);
    // `write` replaces an existing file: a retry after a partial write must not append.
    file.write(bytes.bytes);
    const size = typeof file.size === 'number' ? file.size : bytes.bytes.byteLength;
    return { localUri: file.uri, sizeBytes: size };
  }

  async delete(localUri: string): Promise<void> {
    const file = new File(localUri);
    if (file.exists) file.delete();
  }

  exists(localUri: string): boolean {
    return new File(localUri).exists;
  }
}

function notFound(): { kind: 'server'; status: number; code: 'not_found'; details: object } {
  return { kind: 'server', status: 404, code: 'not_found', details: {} };
}

/** The app's transport; the engine takes it by constructor for tests. */
export const downloadTransport: DownloadTransport = new ApiDownloadTransport(api);
