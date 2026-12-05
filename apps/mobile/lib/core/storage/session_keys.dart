/// Keys in the platform keystore.
///
/// Tokens are never written anywhere else and never logged (`docs/SECURITY.md`
/// §4, AC-04). The two non-secret values live here as well because one store is
/// one place to audit, and because the upload queue and the telemetry buffer
/// both need the device id the login created.
abstract final class SessionKeys {
  /// Opaque rotating refresh token. The only secret stored on the device.
  static const String refreshToken = 'berrydisco.refresh_token';

  /// Server origin, so a restart does not ask for it again.
  static const String serverOrigin = 'berrydisco.server_origin';

  /// Stable per-install id sent as `LoginRequest.deviceId` and used as the
  /// `(deviceId, eventId)` dedupe key of `POST /playback/events`.
  static const String deviceId = 'berrydisco.device_id';
}
