import React, { useCallback, useEffect, useRef } from "react";
import { View } from "react-native";
import * as SplashScreen from "expo-splash-screen";
import { DefaultTheme, NavigationContainer } from "@react-navigation/native";
import { createNativeStackNavigator } from "@react-navigation/native-stack";
import { AlbumDetailScreen } from "../screens/AlbumDetailScreen";
import { ArtistDetailScreen } from "../screens/ArtistDetailScreen";
import { AutoUpdateMetadataScreen } from "../screens/AutoUpdateMetadataScreen";
import { EditMetadataManuallyScreen } from "../screens/EditMetadataManuallyScreen";
import { FolderDetailScreen } from "../screens/FolderDetailScreen";
import { GenreDetailScreen } from "../screens/GenreDetailScreen";
import { LibraryScreen } from "../screens/LibraryScreen";
import { NowPlayingScreen } from "../screens/NowPlayingScreen";
import { PermissionDeniedScreen } from "../screens/PermissionDeniedScreen";
import { PermissionScreen } from "../screens/PermissionScreen";
import { QueueScreen } from "../screens/QueueScreen";
import { SearchScreen } from "../screens/SearchScreen";
import { SelectSongsScreen } from "../screens/SelectSongsScreen";
import { useLibraryAccess } from "../state/LibraryContext";
import { THEME_COLORS } from "../theme/tokens";
import type { RootStackParamList } from "./types";

const Stack = createNativeStackNavigator<RootStackParamList>();

const VAULTPLAY_NAV_THEME = {
  ...DefaultTheme,
  dark: false,
  colors: {
    ...DefaultTheme.colors,
    primary: THEME_COLORS.primary,
    background: THEME_COLORS.surface,
    card: THEME_COLORS.surface,
    text: THEME_COLORS.onSurface,
    border: THEME_COLORS.outlineVariant,
    notification: THEME_COLORS.primary,
  },
};

export function RootNavigator(): React.JSX.Element {
  const accessState = useLibraryAccess();
  const splashHiddenRef = useRef(false);

  const hideSplashIfReady = useCallback(() => {
    if (accessState !== "loading" && !splashHiddenRef.current) {
      splashHiddenRef.current = true;
      void SplashScreen.hideAsync().catch(() => {});
    }
  }, [accessState]);

  useEffect(() => {
    hideSplashIfReady();
  }, [hideSplashIfReady]);

  if (accessState === "loading") {
    // Native splash screen stays visible during the brief async SQLite + permission check
    return <View style={{ flex: 1, backgroundColor: THEME_COLORS.surface }} />;
  }

  return (
    <View style={{ flex: 1 }} onLayout={hideSplashIfReady}>
      <NavigationContainer theme={VAULTPLAY_NAV_THEME}>
        <Stack.Navigator
          screenOptions={{
            headerShown: false,
            contentStyle: { backgroundColor: THEME_COLORS.surface },
            animation: "slide_from_right",
            freezeOnBlur: true,
          }}
        >
          {accessState === "needs_permission" ? (
            <Stack.Screen name="Permission" component={PermissionScreen} />
          ) : accessState === "denied" ? (
            <Stack.Screen
              name="PermissionDenied"
              component={PermissionDeniedScreen}
            />
          ) : (
            <>
              <Stack.Screen name="Library" component={LibraryScreen} />
              <Stack.Screen name="AlbumDetail" component={AlbumDetailScreen} />
              <Stack.Screen
                name="ArtistDetail"
                component={ArtistDetailScreen}
              />
              <Stack.Screen name="GenreDetail" component={GenreDetailScreen} />
              <Stack.Screen
                name="FolderDetail"
                component={FolderDetailScreen}
              />
              <Stack.Screen
                name="Search"
                component={SearchScreen}
                options={{
                  animation: "fade_from_bottom",
                }}
              />
              <Stack.Screen
                name="NowPlaying"
                component={NowPlayingScreen}
                options={{
                  presentation: "modal",
                  animation: "slide_from_bottom",
                }}
              />
              <Stack.Screen
                name="Queue"
                component={QueueScreen}
                options={{
                  presentation: "modal",
                  animation: "slide_from_bottom",
                }}
              />
              <Stack.Screen
                name="SelectSongs"
                component={SelectSongsScreen}
                options={{
                  animation: "fade",
                }}
              />
              <Stack.Screen
                name="AutoUpdateMetadata"
                component={AutoUpdateMetadataScreen}
              />
              <Stack.Screen
                name="EditMetadataManually"
                component={EditMetadataManuallyScreen}
              />
            </>
          )}
        </Stack.Navigator>
      </NavigationContainer>
    </View>
  );
}
