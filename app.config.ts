import type { ExpoConfig } from "expo/config";

const config: ExpoConfig = {
  name: "VaultPlay",
  slug: "vault-play",
  version: "0.1.0",
  orientation: "portrait",
  userInterfaceStyle: "light",
  android: {
    package: "com.vaultplay.app",
    allowBackup: false,
    blockedPermissions: [
      "android.permission.WRITE_EXTERNAL_STORAGE",
      "android.permission.READ_MEDIA_VISUAL_USER_SELECTED",
      "android.permission.READ_MEDIA_IMAGES",
      "android.permission.READ_MEDIA_VIDEO",
    ],
    adaptiveIcon: {
      backgroundColor: "#00685F",
    },
  },
  plugins: [
    [
      "expo-build-properties",
      {
        android: {
          minSdkVersion: 30,
          compileSdkVersion: 36,
          targetSdkVersion: 36,
        },
      },
    ],
    "expo-sqlite",
    "./plugins/withVaultPlayAndroid",
  ],
};

export default config;
