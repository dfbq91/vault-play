import { AppRegistry } from "react-native";
import { registerRootComponent } from "expo";
import App from "./App";
import { bootstrapPlayback } from "./src/playback/bootstrap";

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
