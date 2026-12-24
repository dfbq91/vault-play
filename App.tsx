import "./global.css";
import React from "react";
import { useFonts } from "expo-font";
import { GestureHandlerRootView } from "react-native-gesture-handler";
import { SafeAreaProvider } from "react-native-safe-area-context";
import { DeleteConfirmDialog } from "./src/components/DeleteConfirmDialog";
import { SongMenuSheet } from "./src/components/SongMenuSheet";
import { ToastHost } from "./src/components/ToastHost";
import { RootNavigator } from "./src/navigation/RootNavigator";
import { LibraryProvider } from "./src/state/LibraryContext";
import { PlaybackProvider } from "./src/state/PlaybackContext";
import { SongOverlayProvider } from "./src/state/SongOverlayContext";
import { ThemeProvider } from "./src/state/ThemeContext";
import { ToastProvider } from "./src/state/ToastContext";
import { VAULTPLAY_FONTS } from "./src/theme/fonts";

export default function App(): React.JSX.Element {
  // Fonts are natively embedded in assets/fonts via the expo-font config plugin
  // for synchronous frame-0 availability; keep a non-blocking useFonts fallback
  // for older dev clients without stalling provider or SQLite startup.
  useFonts(VAULTPLAY_FONTS);

  return (
    <GestureHandlerRootView style={{ flex: 1 }}>
      <SafeAreaProvider>
        <ThemeProvider>
          <ToastProvider>
            <PlaybackProvider>
              <LibraryProvider>
                <SongOverlayProvider>
                  <RootNavigator />
                  <SongMenuSheet />
                  <DeleteConfirmDialog />
                  <ToastHost />
                </SongOverlayProvider>
              </LibraryProvider>
            </PlaybackProvider>
          </ToastProvider>
        </ThemeProvider>
      </SafeAreaProvider>
    </GestureHandlerRootView>
  );
}
