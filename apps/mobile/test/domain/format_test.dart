import 'package:flutter_test/flutter_test.dart';

import 'package:berrydisco/features/library/domain/format.dart';

void main() {
  group('formatDurationMs', () {
    test('uses m:ss below an hour', () {
      expect(formatDurationMs(0), '0:00');
      expect(formatDurationMs(9000), '0:09');
      expect(formatDurationMs(293000), '4:53');
      expect(formatDurationMs(3599000), '59:59');
    });

    test('uses h:mm:ss from one hour', () {
      expect(formatDurationMs(3600000), '1:00:00');
      expect(formatDurationMs(4201000), '1:10:01');
      expect(formatDurationMs(9184000), '2:33:04');
    });

    test('rounds to the nearest second, never negative', () {
      expect(formatDurationMs(1499), '0:01');
      expect(formatDurationMs(-1000), '0:00');
    });
  });

  group('formatBytes', () {
    test('uses binary units with one decimal', () {
      expect(formatBytes(0), '0 B');
      expect(formatBytes(999), '999 B');
      expect(formatBytes(1024), '1.0 KB');
      expect(formatBytes(432876000), '412.8 MB');
      expect(formatBytes(1288490188), '1.2 GB');
    });
  });

  group('formatBitrate and formatSampleRate', () {
    test('keeps the units the contract states', () {
      expect(formatBitrate(320), '320 kbps');
      expect(formatBitrate(1411), '1411 kbps');
      expect(formatSampleRate(44100), '44.1 kHz');
      expect(formatSampleRate(96000), '96 kHz');
      expect(formatSampleRate(8000), '8 kHz');
    });
  });

  group('formatCount', () {
    test('groups thousands', () {
      expect(formatCount(0), '0');
      expect(formatCount(999), '999');
      expect(formatCount(9214), '9,214');
      expect(formatCount(100000), '100,000');
      expect(formatCount(-1200), '-1,200');
    });
  });

  group('formatDate', () {
    final now = DateTime.utc(2026, 12, 5, 12);

    test('is relative under seven days', () {
      expect(
        formatDate(DateTime.utc(2026, 12, 5, 11, 30), now: now),
        'Just now',
      );
      expect(formatDate(DateTime.utc(2026, 12, 5, 9), now: now), '3 hours ago');
      expect(formatDate(DateTime.utc(2026, 12, 4, 12), now: now), 'Yesterday');
      expect(formatDate(DateTime.utc(2026, 12, 2, 12), now: now), '3 days ago');
    });

    test('is absolute from seven days', () {
      expect(formatDate(DateTime.utc(2026, 11, 12), now: now), '12 Nov 2026');
      expect(formatDate(DateTime.utc(2025, 4, 1), now: now), '1 Apr 2025');
    });
  });
}
