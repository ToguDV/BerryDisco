/**
 * `design/DESIGN.md` §7 number and date formats, ported from `format_test.dart` case for case.
 * A failing case here is a screen showing "3.4 minutes" or "1,5 GB".
 */

import {
  formatBitrate,
  formatBytes,
  formatCount,
  formatDate,
  formatDurationMs,
  formatSampleRate,
} from '../domain/format';
import {
  artistSecondaryLine,
  genreSecondaryLine,
  trackSecondaryLine,
} from './widgets/copy';
import { makeArtist, makeGenre, makeTrack } from '../data/testFixtures';

describe('formatDurationMs', () => {
  it('uses m:ss below an hour', () => {
    expect(formatDurationMs(0)).toBe('0:00');
    expect(formatDurationMs(9000)).toBe('0:09');
    expect(formatDurationMs(293000)).toBe('4:53');
    expect(formatDurationMs(3599000)).toBe('59:59');
  });

  it('uses h:mm:ss from one hour', () => {
    expect(formatDurationMs(3600000)).toBe('1:00:00');
    expect(formatDurationMs(4201000)).toBe('1:10:01');
    expect(formatDurationMs(9184000)).toBe('2:33:04');
  });

  it('rounds to the nearest second and never prints a negative duration', () => {
    expect(formatDurationMs(1499)).toBe('0:01');
    expect(formatDurationMs(-1000)).toBe('0:00');
  });
});

describe('formatBytes', () => {
  it('uses binary units with one decimal', () => {
    expect(formatBytes(0)).toBe('0 B');
    expect(formatBytes(999)).toBe('999 B');
    expect(formatBytes(1024)).toBe('1.0 KB');
    expect(formatBytes(432876000)).toBe('412.8 MB');
    expect(formatBytes(1288490188)).toBe('1.2 GB');
  });
});

describe('formatBitrate and formatSampleRate', () => {
  it('keeps the units the contract states', () => {
    expect(formatBitrate(320)).toBe('320 kbps');
    expect(formatBitrate(1411)).toBe('1411 kbps');
    expect(formatSampleRate(44100)).toBe('44.1 kHz');
    expect(formatSampleRate(96000)).toBe('96 kHz');
    expect(formatSampleRate(8000)).toBe('8 kHz');
  });
});

describe('formatCount', () => {
  it('groups thousands without compacting', () => {
    expect(formatCount(0)).toBe('0');
    expect(formatCount(999)).toBe('999');
    expect(formatCount(9214)).toBe('9,214');
    expect(formatCount(100000)).toBe('100,000');
    expect(formatCount(-1200)).toBe('-1,200');
  });
});

describe('formatDate', () => {
  const now = new Date('2026-12-05T12:00:00Z');

  it('is relative under seven days', () => {
    expect(formatDate('2026-12-05T11:30:00Z', now)).toBe('Just now');
    expect(formatDate('2026-12-05T09:00:00Z', now)).toBe('3 hours ago');
    expect(formatDate('2026-12-04T12:00:00Z', now)).toBe('Yesterday');
    expect(formatDate('2026-12-02T12:00:00Z', now)).toBe('3 days ago');
  });

  it('is absolute from seven days', () => {
    expect(formatDate('2026-11-12T00:00:00Z', now)).toBe('12 Nov 2026');
    expect(formatDate('2025-04-01T00:00:00Z', now)).toBe('1 Apr 2025');
  });
});

describe('row secondary lines', () => {
  it('is artist · duration for a track', () => {
    expect(trackSecondaryLine(makeTrack({ durationMs: 372000 }))).toBe(
      'Aphex Twin · 6:12',
    );
    expect(
      trackSecondaryLine(
        makeTrack({
          artists: [
            { id: 'a', name: 'Aphex Twin' },
            { id: 'b', name: 'Polygon Window' },
          ],
        }),
      ),
    ).toBe('Aphex Twin, Polygon Window · 4:53');
  });

  it('is two counts for an artist and one for a genre', () => {
    expect(artistSecondaryLine(makeArtist({ albumCount: 6, trackCount: 9214 }))).toBe(
      '6 albums · 9,214 tracks',
    );
    expect(genreSecondaryLine(makeGenre({ trackCount: 389 }))).toBe('389 tracks');
  });
});
