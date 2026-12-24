import React, { useCallback, useEffect, useMemo, useRef } from "react";
import { View } from "react-native";
import * as SplashScreen from "expo-splash-screen";
import {
  DarkTheme,
  DefaultTheme,
  NavigationContainer,
} from "@react-navigation/native";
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
import { useTheme } from "../state/ThemeContext";
import type { RootStackParamList } from "./types";

const Stack = createNativeStackNavigator<RootStackParamList>();

export function RootNavigator(): React.JSX.Element {
  const accessState = useLibraryAccess();
  const { isDark, colors } = useTheme();
  const splashHiddenRef = useRef(false);

  const navTheme = useMemo(() => {
    const base = isDark ? DarkTheme : DefaultTheme;
    return {
      ...base,
      dark: isDark,
      colors: {
        ...base.colors,
        primary: colors.primary,
        background: colors.surface,
        card: colors.surface,
        text: colors.onSurface,
        border: colors.outlineVariant,
        notification: colors.primary,
      },
    };
  }, [isDark, colors]);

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
    return <View style={{ flex: 1, backgroundColor: colors.surface }} />;
  }

  return (
    <View style={{ flex: 1 }} onLayout={hideSplashIfReady}>
      <NavigationContainer theme={navTheme}>
        <Stack.Navigator
          screenOptions={{
            headerShown: false,
            contentStyle: { backgroundColor: colors.surface },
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
