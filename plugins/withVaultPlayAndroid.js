const fs = require("fs");
const path = require("path");
const {
  withAndroidManifest,
  withDangerousMod,
  withGradleProperties,
  AndroidConfig,
} = require("expo/config-plugins");

const AUTOMOTIVE_APP_DESC_XML = `<?xml version="1.0" encoding="utf-8"?>
<automotiveApp>
    <uses name="media" />
</automotiveApp>
`;

/**
 * Configures VaultPlay's Android-only native requirements deterministically
 * across `expo prebuild --clean`:
 * - Android Auto descriptor resource (`res/xml/automotive_app_desc.xml`)
 * - `<meta-data android:name="com.google.android.gms.car.application" ... />`
 * - Local audio permissions: READ_MEDIA_AUDIO (API 33+) and READ_EXTERNAL_STORAGE (maxSdkVersion 32)
 *
 * Note: react-native-audio-browser's merged AndroidManifest already declares
 * com.audiobrowser.Service (MediaLibraryService, foregroundServiceType="mediaPlayback"),
 * com.audiobrowser.HeadlessTaskService, FOREGROUND_SERVICE, FOREGROUND_SERVICE_MEDIA_PLAYBACK,
 * WAKE_LOCK, and MediaButtonReceiver.
 */
function withVaultPlayAndroid(config) {
  config = withDangerousMod(config, [
    "android",
    async (modConfig) => {
      const xmlDir = path.join(
        modConfig.modRequest.platformProjectRoot,
        "app",
        "src",
        "main",
        "res",
        "xml"
      );
      fs.mkdirSync(xmlDir, { recursive: true });
      fs.writeFileSync(
        path.join(xmlDir, "automotive_app_desc.xml"),
        AUTOMOTIVE_APP_DESC_XML,
        "utf8"
      );
      return modConfig;
    },
  ]);

  config = withAndroidManifest(config, (modConfig) => {
    const manifest = modConfig.modResults.manifest;

    // 1. Add Android Auto meta-data to <application>
    const mainApp = AndroidConfig.Manifest.getMainApplicationOrThrow(
      modConfig.modResults
    );
    mainApp["meta-data"] = mainApp["meta-data"] || [];
    const carMetaName = "com.google.android.gms.car.application";
    const existingCarMeta = mainApp["meta-data"].find(
      (item) => item.$ && item.$["android:name"] === carMetaName
    );
    if (existingCarMeta) {
      existingCarMeta.$["android:resource"] = "@xml/automotive_app_desc";
    } else {
      mainApp["meta-data"].push({
        $: {
          "android:name": carMetaName,
          "android:resource": "@xml/automotive_app_desc",
        },
      });
    }

    // 2. Ensure audio read permissions (API 33+ and API 30-32) with zero WRITE_EXTERNAL_STORAGE
    manifest["uses-permission"] = manifest["uses-permission"] || [];
    const permissions = manifest["uses-permission"];

    const ensurePermission = (name, extraAttrs = {}) => {
      const existing = permissions.find(
        (p) => p.$ && p.$["android:name"] === name
      );
      if (existing) {
        Object.assign(existing.$, extraAttrs);
      } else {
        permissions.push({
          $: {
            "android:name": name,
            ...extraAttrs,
          },
        });
      }
    };

    ensurePermission("android.permission.READ_MEDIA_AUDIO");
    ensurePermission("android.permission.READ_EXTERNAL_STORAGE", {
      "android:maxSdkVersion": "32",
    });
    ensurePermission("android.permission.INTERNET");
    ensurePermission("android.permission.ACCESS_NETWORK_STATE");

    return modConfig;
  });

  // 3. Disable unused Fresco animated GIF native dependency to trim APK size & startup overhead
  config = withGradleProperties(config, (modConfig) => {
    const props = modConfig.modResults;
    const existing = props.find(
      (item) => item.type === "property" && item.key === "expo.gif.enabled"
    );
    if (existing) {
      existing.value = "false";
    } else {
      props.push({
        type: "property",
        key: "expo.gif.enabled",
        value: "false",
      });
    }
    return modConfig;
  });

  return config;
}

module.exports = withVaultPlayAndroid;
