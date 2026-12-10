import React, { useState } from "react";
import { Pressable, ScrollView, Text, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { MaterialSymbol } from "../components/MaterialSymbol";
import { useLibraryActions } from "../state/LibraryContext";
import { THEME_COLORS } from "../theme/tokens";

/**
 * Music access permission screen (SPEC.md lines 153-164 & Stitch Permission Light).
 */
export function PermissionScreen(): React.JSX.Element {
  const insets = useSafeAreaInsets();
  const { requestMusicAccess, chooseFolderManually } = useLibraryActions();
  const [busy, setBusy] = useState(false);

  const handleAllow = async () => {
    if (busy) return;
    setBusy(true);
    try {
      await requestMusicAccess();
    } finally {
      setBusy(false);
    }
  };

  const handleChooseFolders = async () => {
    if (busy) return;
    setBusy(true);
    try {
      await chooseFolderManually();
    } finally {
      setBusy(false);
    }
  };

  return (
    <View
      className="flex-1 bg-surface"
      style={{
        paddingTop: Math.max(insets.top, 16),
        paddingBottom: Math.max(insets.bottom, 20),
      }}
    >
      <ScrollView
        contentContainerStyle={{
          flexGrow: 1,
          justifyContent: "space-between",
          paddingHorizontal: 24,
          paddingVertical: 16,
        }}
        showsVerticalScrollIndicator={false}
      >
        {/* Top bar */}
        <View className="flex-row items-center justify-between">
          <View className="flex-row items-center gap-gutter-sm">
            <View className="w-10 h-10 rounded-md bg-primary items-center justify-center">
              <MaterialSymbol
                name="album"
                size={22}
                color={THEME_COLORS.onPrimary}
                filled
              />
            </View>
            <Text className="font-title text-title-lg text-on-surface">
              VaultPlay
            </Text>
          </View>

          <View className="px-gutter-md py-gutter-xs rounded-full bg-surface-container">
            <Text className="font-label text-label-md text-tertiary">
              Offline only
            </Text>
          </View>
        </View>

        {/* Main value proposition */}
        <View className="gap-gutter-xl py-gutter-xl">
          <View className="w-20 h-20 rounded-xl bg-surface-container border border-outline-variant items-center justify-center">
            <MaterialSymbol
              name="folder_open"
              size={40}
              color={THEME_COLORS.primary}
              filled
            />
          </View>

          <View className="gap-gutter-md">
            <Text className="font-headline text-display-lg-mobile text-on-surface">
              Access music stored on your device
            </Text>
            <Text className="font-body text-body-lg text-on-surface-variant">
              VaultPlay scans your local audio files and mirrors your
              folders—like Salsa or Jazz—without accounts, streaming, or
              uploads.
            </Text>
          </View>

          <View className="rounded-lg bg-surface-container-low p-gutter-lg gap-gutter-md">
            <FeatureItem
              icon="library_music"
              title="Automatic metadata library"
              description="Organizes songs, albums, artists, and genres from your file tags."
            />
            <FeatureItem
              icon="folder"
              title="Mirrors your folders"
              description="Browse your exact device folders whenever you want."
            />
            <FeatureItem
              icon="lock"
              title="Private by design"
              description="Audio files stay on your phone. Nothing is ever sent online."
            />
          </View>
        </View>

        {/* CTAs & footer */}
        <View className="gap-gutter-md">
          <Pressable
            onPress={() => void handleAllow()}
            disabled={busy}
            accessibilityRole="button"
            className="min-h-[52px] px-gutter-xl rounded-full bg-primary items-center justify-center"
            style={({ pressed }) =>
              pressed
                ? { backgroundColor: THEME_COLORS.primaryContainer }
                : undefined
            }
          >
            <Text className="font-label text-label-lg text-on-primary">
              Allow music access
            </Text>
          </Pressable>

          <Pressable
            onPress={() => void handleChooseFolders()}
            disabled={busy}
            accessibilityRole="button"
            className="min-h-[52px] px-gutter-xl rounded-full bg-surface-container-high items-center justify-center"
            style={({ pressed }) =>
              pressed
                ? { backgroundColor: THEME_COLORS.surfaceContainerHighest }
                : undefined
            }
          >
            <Text className="font-label text-label-lg text-on-surface">
              Choose folders manually
            </Text>
          </Pressable>

          <Text className="font-body text-label-md text-on-surface-variant text-center pt-gutter-xs">
            You can pick specific folders like /Music/Salsa in the system file
            picker.
          </Text>
        </View>
      </ScrollView>
    </View>
  );
}

function FeatureItem({
  icon,
  title,
  description,
}: {
  icon: "library_music" | "folder" | "lock";
  title: string;
  description: string;
}): React.JSX.Element {
  return (
    <View className="flex-row items-start gap-gutter-md">
      <View className="pt-0.5">
        <MaterialSymbol name={icon} size={22} color={THEME_COLORS.primary} />
      </View>
      <View className="flex-1 gap-gutter-xs">
        <Text className="font-title text-title-md text-on-surface">
          {title}
        </Text>
        <Text className="font-body text-body-md text-on-surface-variant">
          {description}
        </Text>
      </View>
    </View>
  );
}
