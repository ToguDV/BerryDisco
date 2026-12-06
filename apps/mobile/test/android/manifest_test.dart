import 'dart:io';

import 'package:flutter_test/flutter_test.dart';
import 'package:xml/xml.dart';

/// The Android controls from `docs/SECURITY.md` §4.2 M1–M3 and M7 that live in XML, and that
/// therefore cannot be asserted from Dart code: cleartext, backups, and which components an
/// external app can reach.
///
/// `flutter test` runs with the package root (`apps/mobile`) as the working directory, so the
/// paths below are the real, shipped files — not copies.
void main() {
  const String manifestPath = 'android/app/src/main/AndroidManifest.xml';
  const String networkConfigPath =
      'android/app/src/main/res/xml/network_security_config.xml';
  const String extractionRulesPath =
      'android/app/src/main/res/xml/data_extraction_rules.xml';
  const String exportedComponents = 'exported';

  late XmlDocument manifest;
  late XmlElement application;

  /// Manifest attributes are unprefixed-`android:`; network-security attributes are unprefixed.
  String attr(XmlElement element, String name) =>
      element.getAttribute('android:$name') ?? element.getAttribute(name) ?? '';

  /// Components the merged manifest will actually carry. A node with `tools:node="remove"`
  /// is a cancellation of a library declaration, not a component of this app (M3).
  List<XmlElement> components(XmlElement app) => app.childElements
      .where(
        (element) =>
            const <String>[
              'activity',
              'activity-alias',
              'service',
              'receiver',
              'provider',
            ].contains(element.name.local) &&
            element.getAttribute('tools:node') != 'remove',
      )
      .toList();

  setUpAll(() {
    manifest = XmlDocument.parse(File(manifestPath).readAsStringSync());
    application = manifest.findAllElements('application').single;
  });

  group('AndroidManifest.xml', () {
    test('denies cleartext traffic, in both places the platform reads', () {
      expect(attr(application, 'usesCleartextTraffic'), 'false');
      expect(
        attr(application, 'networkSecurityConfig'),
        '@xml/network_security_config',
      );
    });

    test('disables backup and points at the extraction rules', () {
      expect(attr(application, 'allowBackup'), 'false');
      expect(
        attr(application, 'dataExtractionRules'),
        '@xml/data_extraction_rules',
      );
      // No `fullBackupContent` opt-in: the app has nothing worth restoring into a cloud account
      // it cannot revoke device by device (M7).
      expect(attr(application, 'fullBackupContent'), isEmpty);
    });

    test(
      'exports the launcher activity and the media session, and nothing else',
      () {
        final exported = components(application)
            .map(
              (element) =>
                  MapEntry(attr(element, 'name'), attr(element, 'exported')),
            )
            .toList();

        expect(
          exported
              .where((entry) => entry.value == 'true')
              .map((entry) => entry.key)
              .toSet(),
          <String>{
            '.MainActivity',
            // audio_service's media session: Android resolves these by intent action, so they
            // must be exported. See SECURITY §4.2 M3 for what an external app can invoke.
            'com.ryanheise.audioservice.AudioService',
            'com.ryanheise.audioservice.MediaButtonReceiver',
          },
        );
        // Everything else is explicitly closed rather than left to the platform default.
        for (final entry in exported.where((entry) => entry.value != 'true')) {
          expect(
            entry.value,
            'false',
            reason: '${entry.key} must declare exported="false"',
          );
        }
      },
    );

    test('removes the plugin receivers the app never uses', () {
      // The merged manifest is the app's authority, and `tools:node="remove"` is how a
      // component a library declares but this app does not use stops existing. Both entries
      // below are boot-related, and the app runs with `autoRunOnBoot: false` (SECURITY §4.2
      // M3), so an exported receiver with a BOOT_COMPLETED filter would be pure exposure.
      final removedReceivers = manifest
          .findAllElements('receiver')
          .where((element) => element.getAttribute('tools:node') == 'remove')
          .map((element) => attr(element, 'name'))
          .toSet();
      expect(
        removedReceivers,
        contains('com.pravera.flutter_foreground_task.service.RebootReceiver'),
      );
      final removedPermissions = manifest
          .findAllElements('uses-permission')
          .where((element) => element.getAttribute('tools:node') == 'remove')
          .map((element) => attr(element, 'name'))
          .toSet();
      expect(
        removedPermissions,
        contains('android.permission.RECEIVE_BOOT_COMPLETED'),
      );
    });

    test('keeps no webview, no deep link and no cleartext escape hatch', () {
      expect(manifest.findAllElements('webview').toList(), isEmpty);
      for (final filter in application.findAllElements('intent-filter')) {
        final actions = filter
            .findAllElements('action')
            .map((action) => attr(action, 'name'))
            .toList();
        // M4: no deep links at MVP. The only intent filters are the launcher entry point, the
        // media browser and the media button.
        expect(
          actions,
          isNot(contains('android.intent.action.VIEW')),
          reason: 'a VIEW filter would open the app from an external intent',
        );
      }
    });

    test('has no exported provider that could hand out files', () {
      final providers = application.findAllElements('provider').toList();
      for (final provider in providers) {
        expect(attr(provider, 'exported'), isNot('true'));
        expect(attr(provider, 'grantUriPermissions'), isNot('true'));
      }
    });
  });

  group('network_security_config.xml', () {
    test('denies cleartext by default and permits it only on loopback', () {
      final config = XmlDocument.parse(
        File(networkConfigPath).readAsStringSync(),
      );
      final baseConfig = config.findAllElements('base-config').toList();
      expect(baseConfig, hasLength(1));
      expect(attr(baseConfig.single, 'cleartextTrafficPermitted'), 'false');

      final cleartextDomains = config
          .findAllElements('domain-config')
          .where(
            (element) => attr(element, 'cleartextTrafficPermitted') == 'true',
          )
          .toList();
      expect(cleartextDomains, hasLength(1));
      expect(
        cleartextDomains.single
            .findAllElements('domain')
            .map((domain) => domain.innerText.trim())
            .toSet(),
        <String>{'127.0.0.1', 'localhost'},
      );
      for (final domain in cleartextDomains.single.findAllElements('domain')) {
        expect(attr(domain, 'includeSubdomains'), 'false');
      }
    });

    test('declares no debug-overrides in the release config', () {
      final config = XmlDocument.parse(
        File(networkConfigPath).readAsStringSync(),
      );
      expect(config.findAllElements('debug-overrides').toList(), isEmpty);
      expect(config.findAllElements('trust-anchors').toList(), isEmpty);
    });

    test('is the only network policy, in every build type', () {
      // SECURITY §4.2 M2: a debug build must trust exactly what a release build trusts. A
      // variant that pointed at its own config (usually to trust user CAs) would make "it
      // worked in debug" meaningless, so any variant override fails the test.
      for (final variant in <String>['debug', 'profile']) {
        final manifestFile = File(
          'android/app/src/$variant/AndroidManifest.xml',
        );
        if (manifestFile.existsSync()) {
          final document = XmlDocument.parse(manifestFile.readAsStringSync());
          for (final element in document.findAllElements('application')) {
            expect(
              element.getAttribute('android:networkSecurityConfig'),
              isNull,
              reason: '$variant must not override network_security_config.xml',
            );
          }
        }
        final variantConfig = File(
          'android/app/src/$variant/res/xml/network_security_config.xml',
        );
        expect(
          variantConfig.existsSync(),
          isFalse,
          reason: '$variant must not ship its own network security config',
        );
      }
    });
  });

  group('data_extraction_rules.xml', () {
    test(
      'excludes the wrapped refresh token from backup and device transfer',
      () {
        final rules = XmlDocument.parse(
          File(extractionRulesPath).readAsStringSync(),
        );
        for (final section in <String>['cloud-backup', 'device-transfer']) {
          final excludes = rules
              .findAllElements(section)
              .expand((element) => element.findAllElements('exclude'))
              .map((exclude) => exclude.getAttribute('path') ?? '')
              .toList();
          expect(
            excludes,
            contains('FlutterSecureStorage.xml'),
            reason: '$section must never ship the keystore-wrapped token',
          );
          expect(excludes.every((path) => path.isNotEmpty), isTrue);
        }
      },
    );
  });

  test('the exported attribute on every component is explicit', () {
    // Android 12+ requires `android:exported` on any component with an intent filter; a missing
    // value is a build failure there and an implicit `true` below it.
    for (final component in components(application)) {
      expect(
        component.getAttribute('android:$exportedComponents'),
        isNotNull,
        reason: '${attr(component, 'name')} must declare android:exported',
      );
    }
  });
}
