import { AppRegistry } from "react-native";
import { registerRootComponent } from "expo";
import * as SplashScreen from "expo-splash-screen";
import { enableFreeze } from "react-native-screens";
import App from "./App";
import { bootstrapPlayback } from "./src/playback/bootstrap";

// Suspend React reconciliation on blurred stack screens (e.g. buried Library/Detail screens)
enableFreeze(true);

// Keep native splash visible until startup permission/library access state resolves
void SplashScreen.preventAutoHideAsync().catch(() => {});

/**
 * Invoked by react-native-audio-browser's com.audiobrowser.HeadlessTaskService
 * when Android Auto connects while VaultPlay's phone UI is closed.
 */
AppRegistry.registerHeadlessTask("AudioBrowser", () => async () => {
  try {
    await bootstrapPlayback();
  } catch (err) {
    console.error("[VaultPlay] Headless AudioBrowser bootstrap failed:", err);
  }
});

registerRootComponent(App);
