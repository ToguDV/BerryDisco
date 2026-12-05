import 'dart:async';

import 'package:flutter_riverpod/flutter_riverpod.dart';

import '../../../core/config/api_config.dart';
import '../../../core/http/api_providers.dart';
import '../../../core/storage/device_identity.dart';
import '../../../core/storage/storage_providers.dart';
import '../data/play_event_api_sender.dart';
import '../domain/play_telemetry.dart';

/// Batched play telemetry.
///
/// A provider rather than a screen concern: the player records plays, this timer
/// decides when they leave the device, and nothing about telemetry is visible
/// (`ROADMAP.md` M2: "one endpoint, two thin clients, zero UI").
final playTelemetryProvider = Provider<PlayTelemetry>((ref) {
  final telemetry = PlayTelemetry(
    sender: PlayEventApiSender(ref.watch(apiProvider)),
    deviceId: () => DeviceIdentity(ref.watch(secretStoreProvider)).current(),
    now: () => DateTime.now().toUtc(),
  );
  // A cheap tick; the ten-events-or-thirty-seconds decision lives in the buffer,
  // so this interval only bounds how late a time-based flush can be.
  final timer = Timer.periodic(
    ApiConfig.telemetryTick,
    (_) => unawaited(telemetry.tick()),
  );
  ref.onDispose(() {
    timer.cancel();
    telemetry.dispose();
  });
  return telemetry;
});
