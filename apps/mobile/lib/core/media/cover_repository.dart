import 'dart:typed_data';

import '../config/api_config.dart';
import '../errors/api_failure.dart';
import 'cover_cache.dart';
import 'cover_gateway.dart';
import 'cover_reference.dart';

/// Authenticated cover art with a disk cache.
///
/// Three rules, all of them the contract's:
/// * the bytes come through the bearer-authenticated client, never an
///   unauthenticated `Image.network` (every cover route requires
///   `Authorization: Bearer`);
/// * a track or album without artwork answers 404 `no_cover`, which is a
///   placeholder, not an error and not a retry (`API.md` §8);
/// * an album's artwork is reached through one of its tracks, because that is the
///   only cover route v1 has.
///
/// Offline, a stale entry is served; with no entry at all the caller falls back to
/// the monogram.
final class CoverRepository {
  CoverRepository({
    required this.gateway,
    required this.cache,
    required this.now,
    this.maxAge = ApiConfig.coverCacheMaxAge,
  });

  final CoverGateway gateway;
  final CoverCache cache;
  final DateTime Function() now;
  final Duration maxAge;

  /// Albums whose artwork was already resolved to a track this session, so a
  /// scrolling grid asks once instead of once per rebuild.
  final Map<String, String?> _albumTracks = <String, String?>{};

  /// References the server answered "no artwork" for. Never retried in this
  /// session: the placeholder is the correct rendering.
  final Set<CoverReference> _absent = <CoverReference>{};

  /// Covers already read from disk in this session, so a rebuild is memory-only.
  final Map<CoverReference, Uint8List> _memory = <CoverReference, Uint8List>{};

  /// Cover bytes, or null when there is nothing to show.
  Future<Uint8List?> cover(CoverReference reference) async {
    final remembered = _memory[reference];
    if (remembered != null) return remembered;
    if (_absent.contains(reference)) return null;

    final cached = await cache.read(reference);
    if (cached != null && now().difference(cached.storedAt) < maxAge) {
      _memory[reference] = cached.bytes;
      return cached.bytes;
    }

    final String? trackId;
    try {
      trackId = await _trackIdFor(reference);
    } on ApiFailure {
      // Could not ask (offline, 5xx). Do not memoise an answer we never got.
      return cached?.bytes;
    }
    if (trackId == null) {
      // The server said there is no artwork: the placeholder is the answer.
      _absent.add(reference);
      return cached?.bytes;
    }

    try {
      final bytes = await gateway.trackCover(trackId);
      if (bytes == null || bytes.isEmpty) {
        _absent.add(reference);
        await cache.remove(reference);
        return null;
      }
      final typed = Uint8List.fromList(bytes);
      _memory[reference] = typed;
      await cache.write(reference, typed, now: now());
      return typed;
    } on ApiFailure {
      // Offline, or the server is unhappy: a stale image beats a monogram, and an
      // empty answer leaves the placeholder in place without failing a screen
      // (cover art is never the reason a list cannot be read).
      return cached?.bytes;
    }
  }

  /// The track whose artwork represents [reference].
  Future<String?> _trackIdFor(CoverReference reference) async {
    switch (reference.kind) {
      case CoverKind.track:
        return reference.id;
      case CoverKind.album:
        if (_albumTracks.containsKey(reference.id)) {
          return _albumTracks[reference.id];
        }
        final trackId = await gateway.coverTrackOfAlbum(reference.id);
        _albumTracks[reference.id] = trackId;
        return trackId;
    }
  }

  /// Forgets the in-memory layer. Called when the session ends, because every key
  /// is a server id (ADR-0007).
  void forget() {
    _memory.clear();
    _absent.clear();
    _albumTracks.clear();
  }
}
