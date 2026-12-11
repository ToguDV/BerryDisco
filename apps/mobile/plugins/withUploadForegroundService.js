/**
 * Declares the upload foreground service in the generated app manifest (A17).
 *
 * The service class ships in the local Expo module `modules/upload-keepalive`; this plugin
 * only adds the manifest entry, typed `dataSync` and never exported, so the merged-manifest
 * gate (`scripts/check-generated-manifest.mjs`) can assert it like every other control.
 * `FOREGROUND_SERVICE` and `FOREGROUND_SERVICE_DATA_SYNC` are already in `app.config.js`
 * permissions.
 */
const { withAndroidManifest } = require('@expo/config-plugins');

const SERVICE_NAME = 'expo.modules.uploadkeepalive.UploadForegroundService';

function withUploadForegroundService(config) {
  return withAndroidManifest(config, (modConfig) => {
    const manifest = modConfig.modResults;
    const application = manifest.manifest.application?.[0];
    if (!application) return modConfig;
    application.service = application.service ?? [];
    const existing = application.service.find(
      (service) => service.$?.['android:name'] === SERVICE_NAME,
    );
    const entry = {
      $: {
        'android:name': SERVICE_NAME,
        'android:exported': 'false',
        'android:foregroundServiceType': 'dataSync',
      },
    };
    if (existing) {
      Object.assign(existing.$, entry.$);
    } else {
      application.service.push(entry);
    }
    return modConfig;
  });
}

module.exports = withUploadForegroundService;
