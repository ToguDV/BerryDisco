import { describe, expect, it } from 'vitest';
import type { SoulseekDownload } from '@berrydisco/contracts';
import {
  downloadActionPath,
  downloadErrorText,
  hasActiveDownloads,
  isActiveDownloadStatus,
  soulseekErrorText,
  soulseekSearchPath,
  soulseekStatusLabel,
} from './soulseek';

describe('soulseek download helpers', () => {
  it('distinguishes active from terminal statuses', () => {
    expect(isActiveDownloadStatus('queued')).toBe(true);
    expect(isActiveDownloadStatus('downloading')).toBe(true);
    expect(isActiveDownloadStatus('validating')).toBe(true);
    expect(isActiveDownloadStatus('awaiting_confirmation')).toBe(true);
    expect(isActiveDownloadStatus('importing')).toBe(true);
    expect(isActiveDownloadStatus('succeeded')).toBe(false);
    expect(isActiveDownloadStatus('failed')).toBe(false);
    expect(isActiveDownloadStatus('cancelled')).toBe(false);
    expect(hasActiveDownloads([{ status: 'failed' }, { status: 'importing' }])).toBe(true);
    expect(hasActiveDownloads([{ status: 'failed' }, { status: 'succeeded' }])).toBe(false);
  });

  it('labels every status and maps context-specific errors', () => {
    expect(soulseekStatusLabel('awaiting_confirmation')).toBe('Check file');
    expect(soulseekStatusLabel('succeeded')).toBe('Added');
    expect(soulseekErrorText('service_unavailable')).toBe('Soulseek is not reachable.');
    expect(soulseekErrorText('not_found')).toBe('That result is gone. Search again.');
    expect(soulseekErrorText('rate_limited')).toBe('Too many requests. Wait a moment.');
    expect(soulseekErrorText('validation_failed')).toBe('That input is not valid.');
    expect(soulseekErrorText('unknown_code')).toBe('The request did not complete.');
  });

  it('builds literal action and search paths', () => {
    const id = '0194d3f2-8f1a-7c3e-9b6d-2a4f5c8e1a72';
    expect(downloadActionPath(id, 'confirm')).toBe(`/soulseek/downloads/${id}/confirm`);
    expect(downloadActionPath(id, 'cancel')).toBe(`/soulseek/downloads/${id}/cancel`);
    expect(downloadActionPath(id, 'retry')).toBe(`/soulseek/downloads/${id}/retry`);
    expect(soulseekSearchPath(id)).toBe(`/soulseek/searches/${id}`);
  });

  it('prefers the server error message on a failed download', () => {
    const base = {
      error: null,
    } as unknown as SoulseekDownload;
    expect(
      downloadErrorText({
        ...base,
        error: { code: 'file_damaged', message: 'The downloaded file is damaged.' },
      }),
    ).toBe('The downloaded file is damaged.');
    expect(downloadErrorText({ ...base, error: null })).toBe('The request did not complete.');
  });
});
