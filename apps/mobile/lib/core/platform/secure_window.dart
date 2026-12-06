import 'package:flutter/services.dart';

/// Window-level hardening that only the platform can apply (`docs/SECURITY.md` §4.2 M8).
///
/// `FLAG_SECURE` is turned on for the credentials screen and off when it is left: a
/// screenshot of a playing track is legitimate, a screenshot of a typed password is not.
/// The flag is applied by `MainActivity.kt`, which owns the window; this class is the only
/// caller, so "who may set it" has one answer.
///
/// Every failure is swallowed on purpose: no platform channel means no Android window (a
/// widget test, or a desktop host), and a device that refuses the flag must not turn a login
/// screen into a failure screen. Nothing about the sign-in flow depends on this call.
abstract final class SecureWindow {
  static const MethodChannel _channel = MethodChannel(
    'dev.berrydisco.mobile/window',
  );

  /// Blocks screenshots, screen recording and recents snapshots of the current screen.
  static Future<void> enable() => _setSecure(true);

  /// Restores normal capture behaviour for every other screen.
  static Future<void> disable() => _setSecure(false);

  static Future<void> _setSecure(bool secure) async {
    try {
      await _channel.invokeMethod<void>('setSecure', secure);
    } on MissingPluginException {
      // No Android window under this test host.
    } on PlatformException {
      // A refused flag is not a signed-out user.
    }
  }
}
