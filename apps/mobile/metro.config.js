const { getDefaultConfig } = require('expo/metro-config');

/**
 * The default Expo config, plus one asset type.
 *
 * `expo-sqlite` ships a WebAssembly build for the web target and imports it as an asset; Metro
 * does not treat `.wasm` as an asset by default. The web build exists only for the screenshot
 * harness, but it must bundle for that harness to run at all.
 *
 * `@/*` resolves from tsconfig.json because the Expo Metro config reads
 * `compilerOptions.paths`, so there is no second alias table to keep in sync.
 */
const config = getDefaultConfig(__dirname);
config.resolver.assetExts.push('wasm');
module.exports = config;
