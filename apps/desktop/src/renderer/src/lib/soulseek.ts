import type { SoulseekDownload, SoulseekDownloadStatus } from '@berrydisco/contracts';
import { errorMessage } from './errors';

export const ACTIVE_DOWNLOAD_STATUSES: ReadonlySet<SoulseekDownloadStatus> = new Set([
  'queued',
  'downloading',
  'validating',
  'awaiting_confirmation',
  'importing',
]);

export function isActiveDownloadStatus(status: SoulseekDownloadStatus): boolean {
  return ACTIVE_DOWNLOAD_STATUSES.has(status);
}

export function hasActiveDownloads(items: readonly { status: SoulseekDownloadStatus }[]): boolean {
  return items.some((item) => isActiveDownloadStatus(item.status));
}

export function soulseekStatusLabel(status: SoulseekDownloadStatus): string {
  switch (status) {
    case 'queued':
      return 'Queued';
    case 'downloading':
      return 'Downloading';
    case 'validating':
      return 'Validating';
    case 'awaiting_confirmation':
      return 'Check file';
    case 'importing':
      return 'Importing';
    case 'succeeded':
      return 'Added';
    case 'failed':
      return 'Failed';
    case 'cancelled':
      return 'Cancelled';
  }
}

/** Copy for a failed Soulseek request, in the acquisition context. */
export function soulseekErrorText(code: string | null | undefined): string {
  switch (code) {
    case 'service_unavailable':
      return 'Soulseek is not reachable.';
    case 'not_found':
      return 'That result is gone. Search again.';
    case 'conflict':
      return 'That action conflicts with the server.';
    case 'rate_limited':
      return 'Too many requests. Wait a moment.';
    default:
      return errorMessage(code);
  }
}

export function downloadErrorText(download: SoulseekDownload): string {
  if (download.error?.message) return download.error.message;
  return soulseekErrorText(download.error?.code);
}

export type DownloadAction = 'confirm' | 'cancel' | 'retry';

/** Literal path shapes the route-table guard can resolve against API_PATHS. */
export function downloadActionPath(downloadId: string, action: DownloadAction): string {
  switch (action) {
    case 'confirm':
      return `/soulseek/downloads/${downloadId}/confirm`;
    case 'cancel':
      return `/soulseek/downloads/${downloadId}/cancel`;
    case 'retry':
      return `/soulseek/downloads/${downloadId}/retry`;
  }
}

export function soulseekSearchPath(searchId: string): string {
  return `/soulseek/searches/${searchId}`;
}
