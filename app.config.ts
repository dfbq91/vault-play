import type { ExpoConfig } from "expo/config";

const config: ExpoConfig = {
  name: "VaultPlay",
  slug: "vault-play",
  version: "0.1.0",
  icon: "./assets/icon.png",
  orientation: "portrait",
  userInterfaceStyle: "automatic",
  backgroundColor: "#F8F9FF",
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
      foregroundImage: "./assets/adaptive-icon-foreground.png",
      monochromeImage: "./assets/adaptive-icon-monochrome.png",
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
          enableMinifyInReleaseBuilds: true,
          enableShrinkResourcesInReleaseBuilds: true,
          networkInspector: false,
          extraProguardRules:
            "-keep class com.vaultplay.media.** { *; }\n-keep class com.audiobrowser.** { *; }\n-keep class org.jaudiotagger.** { *; }\n-dontwarn java.awt.**\n-dontwarn javax.imageio.**\n-dontwarn javax.swing.**\n",
        },
      },
    ],
    [
      "expo-font",
      {
        android: {
          fonts: [
            "./node_modules/@expo-google-fonts/commissioner/400Regular/Commissioner_400Regular.ttf",
            "./node_modules/@expo-google-fonts/commissioner/600SemiBold/Commissioner_600SemiBold.ttf",
            "./node_modules/@expo-google-fonts/red-hat-display/600SemiBold/RedHatDisplay_600SemiBold.ttf",
            "./node_modules/@expo-google-fonts/red-hat-display/700Bold/RedHatDisplay_700Bold.ttf",
            "./node_modules/@expo-google-fonts/red-hat-mono/500Medium/RedHatMono_500Medium.ttf",
          ],
        },
      },
    ],
    [
      "expo-splash-screen",
      {
        backgroundColor: "#F8F9FF",
        android: {
          drawable: {
            icon: "./assets/splash-icon.xml",
          },
        },
      },
    ],
    ["expo-sqlite", { enableFTS: true }],
    "./plugins/withVaultPlayAndroid",
  ],
};

export default config;
