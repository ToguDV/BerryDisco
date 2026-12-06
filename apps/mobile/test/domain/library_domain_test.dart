import 'package:flutter_test/flutter_test.dart';

import 'package:berrydisco/features/library/domain/entities.dart';
import 'package:berrydisco/features/library/domain/ordering.dart';
import 'package:berrydisco/features/library/domain/paged.dart';

Track track({
  required String id,
  int discNo = 1,
  int trackNo = 1,
  String title = 'Untitled',
}) => Track(
  id: id,
  title: title,
  artists: const [ArtistRef(id: 'artist-1', name: 'Aphex Twin')],
  albumId: 'album-1',
  albumTitle: 'Selected Ambient Works 85-92',
  albumArtistId: 'artist-1',
  albumArtistName: 'Aphex Twin',
  genreId: null,
  genreName: null,
  discNo: discNo,
  trackNo: trackNo,
  year: 1992,
  durationMs: 293000,
  codec: 'flac',
  container: 'flac',
  bitrateKbps: 812,
  lossless: true,
  sampleRateHz: 44100,
  channels: 2,
  fileSizeBytes: 30015488,
  metadataConfidence: 'high',
  playCount: 0,
  lastPlayedAt: null,
  addedAt: DateTime.utc(2026, 10, 1),
  hasCover: true,
);

void main() {
  group('orderAlbumTracks', () {
    test('orders by disc, then track number', () {
      final ordered = orderAlbumTracks([
        track(id: 'c', discNo: 2, trackNo: 1),
        track(id: 'b', discNo: 1, trackNo: 2),
        track(id: 'a', discNo: 1, trackNo: 1),
      ]);
      expect(ordered.map((t) => t.id), ['a', 'b', 'c']);
    });

    test('sorts unknown numbers last, not first', () {
      final ordered = orderAlbumTracks([
        track(id: 'unknown', trackNo: 0),
        track(id: 'known', trackNo: 3),
      ]);
      expect(ordered.map((t) => t.id), ['known', 'unknown']);
    });

    test('falls back to title then id, and returns an unmodifiable list', () {
      final ordered = orderAlbumTracks([
        track(id: 'b', title: 'Beta'),
        track(id: 'a', title: 'Alpha'),
      ]);
      expect(ordered.map((t) => t.id), ['a', 'b']);
      expect(() => ordered.add(track(id: 'c')), throwsUnsupportedError);
    });
  });

  group('Paged.append', () {
    test('keeps server order and drops an id already present', () {
      final first = Paged<Track>(
        items: [
          track(id: 'a'),
          track(id: 'b'),
        ],
        nextCursor: 'cursor-1',
      );
      final second = Paged<Track>(
        items: [
          track(id: 'b'),
          track(id: 'c'),
        ],
        nextCursor: null,
      );

      final merged = first.append(second, idOf: (item) => item.id);

      expect(merged.items.map((t) => t.id), ['a', 'b', 'c']);
      expect(merged.nextCursor, isNull);
      expect(merged.hasMore, isFalse);
    });

    test('carries the total through when the next page omits it', () {
      final first = Paged<Track>(
        items: [track(id: 'a')],
        nextCursor: 'c1',
        total: 42,
      );
      final merged = first.append(
        const Paged<Track>(items: [], nextCursor: null),
        idOf: (item) => item.id,
      );
      expect(merged.total, 42);
    });
  });
}
