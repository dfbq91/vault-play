import "./global.css";
import React from "react";
import { StatusBar } from "expo-status-bar";
import { SafeAreaProvider } from "react-native-safe-area-context";
import { SpikeScreen } from "./src/spike/SpikeScreen";

export default function App(): React.JSX.Element {
  return (
    <SafeAreaProvider>
      <StatusBar style="dark" />
      <SpikeScreen />
    </SafeAreaProvider>
  );
}
