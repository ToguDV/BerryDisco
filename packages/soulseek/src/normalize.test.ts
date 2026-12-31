import { describe, expect, it } from 'vitest';
import {
  extensionOf,
  normalizeSearchResults,
  remoteBasename,
  remoteFolder,
  soulseekResultId,
  toPublicSoulseekResult,
  type NormalizedSoulseekResult,
} from './normalize.js';
import type { SlskdSearchResponse } from './client.js';

const OPTIONS = {
  allowedExtensions: ['flac', 'mp3', 'm4a', 'ogg', 'opus', 'wav', 'aiff', 'aac'],
  maxSizeBytes: 100_000_000,
};

function response(overrides: Partial<SlskdSearchResponse> = {}): SlskdSearchResponse {
  return {
    username: 'peer_one',
    hasFreeUploadSlot: true,
    queueLength: 0,
    uploadSpeed: 1_000_000,
    files: [
      {
        filename: 'Music\\Aphex Twin\\Selected Ambient Works\\01 Xtal.flac',
        size: 30_000_000,
        extension: 'flac',
        bitRate: 812,
        bitDepth: 16,
        length: 293,
        sampleRate: 44_100,
      },
    ],
    ...overrides,
  };
}

describe('remote filename helpers', () => {
  it('extracts a sanitised base name and folder from both separators', () => {
    expect(remoteBasename('Music\\Album\\01 Track.flac')).toBe('01 Track.flac');
    expect(remoteBasename('Music/Album/01 Track.flac')).toBe('01 Track.flac');
    expect(remoteBasename('../../etc/passwd')).toBe('passwd');
    expect(remoteBasename('bad\u0000name\u001b.mp3')).toBe('badname.mp3');
    expect(remoteFolder('Music\\Album\\01 Track.flac')).toBe('Music\\Album');
    expect(remoteFolder('01 Track.flac')).toBe('');
  });

  it('reads the extension from the base name only', () => {
    expect(extensionOf('folder.flac/01 Track.mp3')).toBe('mp3');
    expect(extensionOf('no-extension')).toBe('');
    expect(extensionOf('.hidden')).toBe('');
  });
});

describe('normalizeSearchResults', () => {
  it('normalises a lossless peer file into the contract shape', () => {
    const { results, truncated } = normalizeSearchResults([response()], OPTIONS);
    expect(truncated).toBe(false);
    expect(results).toHaveLength(1);
    const result = results[0]!;
    expect(result).toMatchObject({
      id: soulseekResultId('peer_one', 'Music\\Aphex Twin\\Selected Ambient Works\\01 Xtal.flac', 30_000_000),
      username: 'peer_one',
      filename: '01 Xtal.flac',
      folder: 'Music\\Aphex Twin\\Selected Ambient Works',
      format: 'flac',
      sizeBytes: 30_000_000,
      bitrateKbps: 812,
      durationMs: 293_000,
      sampleRateHz: 44_100,
      bitDepth: 16,
      lossless: true,
      freeUploadSlot: true,
      queueLength: 0,
      uploadSpeedBps: 1_000_000,
    });
    expect(result.remoteFilename).toBe('Music\\Aphex Twin\\Selected Ambient Works\\01 Xtal.flac');
    expect(toPublicSoulseekResult(result)).not.toHaveProperty('remoteFilename');
    expect(result.id).toMatch(/^[a-f0-9]{32}$/);
  });

  it('filters unsupported extensions, oversize files and locked files and marks truncation', () => {
    const { results, truncated } = normalizeSearchResults(
      [
        response({
          files: [
            { filename: 'a.flac', size: 10, extension: 'flac' },
            { filename: 'b.exe', size: 10, extension: 'exe' },
            { filename: 'c.flac', size: 200_000_000, extension: 'flac' },
            { filename: 'd.wma', size: 10, extension: 'wma' },
            { filename: 'e.mp3', size: 0, extension: 'mp3' },
          ],
        }),
      ],
      OPTIONS,
    );
    expect(results.map((result) => result.filename)).toEqual(['a.flac']);
    expect(truncated).toBe(true);
  });

  it('deduplicates identical peers and sorts free slots, lossless and bitrate first deterministically', () => {
    const duplicate = response({
      files: [{ filename: 'a.flac', size: 10, extension: 'flac', bitRate: 800 }],
    });
    const busyLossy = response({
      username: 'z_peer',
      hasFreeUploadSlot: false,
      files: [{ filename: 'b.mp3', size: 10, extension: 'mp3', bitRate: 320 }],
    });
    const busyHigh = response({
      username: 'a_peer',
      hasFreeUploadSlot: false,
      files: [{ filename: 'c.flac', size: 20, extension: 'flac', bitRate: 1000 }],
    });
    const freeLower = response({
      username: 'm_peer',
      hasFreeUploadSlot: true,
      files: [{ filename: 'd.flac', size: 20, extension: 'flac', bitRate: 700 }],
    });
    const { results } = normalizeSearchResults([duplicate, duplicate, busyLossy, busyHigh, freeLower], OPTIONS);
    expect(results).toHaveLength(4);
    expect(results.map((result) => `${result.username}:${result.filename}`)).toEqual([
      'peer_one:a.flac',
      'm_peer:d.flac',
      'a_peer:c.flac',
      'z_peer:b.mp3',
    ]);
  });

  it('appends the detected extension to a base name that lacks one and caps results', () => {
    const many = Array.from({ length: 5 }, (_, index) =>
      response({
        username: `peer_${index}`,
        files: [{ filename: `track-${index}`, size: 100 + index, extension: 'mp3' }],
      }),
    );
    const { results, truncated } = normalizeSearchResults(many, { ...OPTIONS, maxResults: 3 });
    expect(results).toHaveLength(3);
    expect(truncated).toBe(true);
    expect(results[0]!.filename).toMatch(/^track-\d+\.mp3$/);
    expect(results[0]!.lossless).toBe(false);
  });

  it('drops hostile entries without leaking raw control characters', () => {
    const { results } = normalizeSearchResults(
      [
        response({
          username: 'bad\nname',
          files: [{ filename: '..\\..\\\u0007a.mp3', size: 10, extension: 'mp3' }],
        }),
      ],
      OPTIONS,
    );
    expect(results).toHaveLength(1);
    expect(results[0]!.username).toBe('badname');
    expect(results[0]!.filename).toBe('a.mp3');
    expect(results[0]!.folder).toBe('..\\..');
  });

  it('handles null metadata as null on the contract shape', () => {
    const { results } = normalizeSearchResults(
      [
        response({
          queueLength: null,
          uploadSpeed: null,
          files: [{ filename: 'a.mp3', size: 10, extension: 'mp3' }],
        }),
      ],
      OPTIONS,
    );
    const result: NormalizedSoulseekResult = results[0]!;
    expect(result.bitrateKbps).toBeNull();
    expect(result.durationMs).toBeNull();
    expect(result.sampleRateHz).toBeNull();
    expect(result.bitDepth).toBeNull();
    expect(result.queueLength).toBeNull();
    expect(result.uploadSpeedBps).toBeNull();
  });
});
