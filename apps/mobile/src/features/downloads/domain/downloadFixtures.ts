/**
 * Builders for the download tests. Values are shapes, not assertions: a test that cares about a
 * title passes one, everything else stays defaulted so the state under test is the only thing
 * that varies.
 */

import type { DownloadMetadata, DownloadRecord } from './downloadTask';
import { newDownload } from './downloadTask';

export function makeMetadata(overrides: Partial<DownloadMetadata> = {}): DownloadMetadata {
  return {
    trackId: 't1',
    albumId: 'a1',
    title: 'Xtal',
    artistsLine: 'Aphex Twin',
    albumTitle: 'Selected Ambient Works 85-92',
    durationMs: 295_000,
    discNo: 1,
    trackNo: 1,
    container: 'flac',
    ...overrides,
  };
}

export function makeRecord(overrides: Partial<DownloadRecord> = {}): DownloadRecord {
  const base = newDownload(makeMetadata(overrides), overrides.createdAt ?? 1_000);
  return { ...base, ...overrides };
}

export function makeReady(overrides: Partial<DownloadRecord> = {}): DownloadRecord {
  return makeRecord({
    stage: 'ready',
    sizeBytes: 40_000_000,
    localUri: `file:///downloads/${overrides.trackId ?? 't1'}.flac`,
    completedAt: overrides.completedAt ?? 2_000,
    ...overrides,
  });
}
