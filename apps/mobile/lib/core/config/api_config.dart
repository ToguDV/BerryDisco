/// Non-visual client configuration.
///
/// Visual values (colour, spacing, radius, motion) live in `design/tokens.json`
/// and reach this app only through `lib/design/tokens.g.dart`. The durations here
/// are network timeouts and background policies, not motion.
abstract final class ApiConfig {
  /// Path prefix of the v1 contract (`servers` in `docs/api/openapi.yaml`).
  static const String apiPath = '/api/v1';

  /// Page size for track lists. The contract allows 1–200 and defaults to 50.
  static const int tracksPageSize = 50;

  /// Page size for albums, artists and genres.
  static const int browsePageSize = 50;

  /// AC-02: an unreachable host must fail within 5 s, not after a spinner.
  static const Duration connectTimeout = Duration(seconds: 5);

  static const Duration receiveTimeout = Duration(seconds: 30);

  static const Duration sendTimeout = Duration(seconds: 30);

  /// Value of `LoginRequest.platform` for this client.
  static const String platform = 'android';

  /// Name reported as `LoginRequest.deviceName`, so a revoked phone is recognisable.
  static const String deviceName = 'Android';

  /// Sent as `User-Agent`; the server logs it next to the request id.
  static const String userAgent = 'BerryDisco-Android/0.1.0';

  /// Scroll distance at which the next page is requested. Not a layout value:
  /// it is how early the client starts fetching, so a fling does not reach the
  /// end of the loaded rows.
  static const double paginationPrefetchPixels = 600;

  /// `ROADMAP.md` M2 / ADR-0007: flush playback telemetry at ten events...
  static const int telemetryBatchSize = 10;

  /// ...or thirty seconds, whichever comes first.
  static const Duration telemetryFlushInterval = Duration(seconds: 30);

  /// How often the background tick checks the flush rule. Not a UI duration.
  static const Duration telemetryTick = Duration(seconds: 5);

  /// ADR-0007: at most 200 buffered events...
  static const int telemetryMaxEvents = 200;

  /// ...for at most seven days.
  static const Duration telemetryMaxAge = Duration(days: 7);

  /// Uploads in flight at once (AC-08: at least two).
  static const int maxConcurrentUploads = 2;

  /// Chunk `PUT` attempts before a file is failed. The contract makes a repeated
  /// index a no-op, so a retry cannot corrupt the session.
  static const int uploadAttempts = 3;

  /// Cover art is content-addressed on the server and re-fetched when stale.
  /// `Cache-Control: private, max-age=86400` is the contract's hint; a week of
  /// local reuse keeps the grid from re-downloading on every cold start.
  static const Duration coverCacheMaxAge = Duration(days: 7);
}
