import React from "react";
import { Pressable, ScrollView, Text, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { openAppPermissionSettings } from "../actions";
import { MaterialSymbol } from "../components/MaterialSymbol";
import { useLibraryActions } from "../state/LibraryContext";
import { useToastActions } from "../state/ToastContext";
import { THEME_COLORS } from "../theme/tokens";

/**
 * Permission denied recovery screen (SPEC.md lines 165-170 & Stitch Permission Denied Light).
 */
export function PermissionDeniedScreen(): React.JSX.Element {
  const insets = useSafeAreaInsets();
  const { recheckPermission } = useLibraryActions();
  const { showToast } = useToastActions();

  const handleOpenSettings = async () => {
    showToast("Opening app permission settings");
    try {
      await openAppPermissionSettings();
    } catch (err) {
      console.error("[VaultPlay] Failed to open app settings:", err);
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
          paddingHorizontal: 16,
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
            <Text className="font-headline text-headline-md text-on-surface">
              VaultPlay
            </Text>
          </View>
          <Text className="font-label text-label-md text-on-surface-variant">
            Offline player
          </Text>
        </View>

        {/* Center error & numbered steps */}
        <View className="items-center gap-gutter-lg py-gutter-xl">
          <View className="w-20 h-20 rounded-full bg-error-container items-center justify-center">
            <MaterialSymbol
              name="folder_off"
              size={36}
              color={THEME_COLORS.error}
            />
          </View>

          <View className="items-center gap-gutter-sm px-gutter-md">
            <Text className="font-headline text-display-lg-mobile text-on-surface text-center">
              Music access is off
            </Text>
            <Text className="font-body text-body-lg text-on-surface-variant text-center">
              VaultPlay needs permission to read audio files stored on your
              device. Nothing leaves your phone.
            </Text>
          </View>

          <View className="w-full p-gutter-lg rounded-md bg-surface-container-low border border-outline-variant gap-gutter-md">
            <StepRow number={1} text="Open your device Settings" />
            <StepRow
              number={2}
              text="Allow Music & Audio access for VaultPlay"
            />
          </View>
        </View>

        {/* Recovery CTAs */}
        <View className="gap-gutter-md">
          <Pressable
            onPress={() => void handleOpenSettings()}
            accessibilityRole="button"
            className="flex-row items-center justify-center gap-gutter-sm min-h-[52px] px-gutter-xl rounded-full bg-primary"
            style={({ pressed }) =>
              pressed
                ? { backgroundColor: THEME_COLORS.primaryContainer }
                : undefined
            }
          >
            <MaterialSymbol
              name="settings"
              size={20}
              color={THEME_COLORS.onPrimary}
            />
            <Text className="font-label text-label-lg text-on-primary">
              Open Settings
            </Text>
          </Pressable>

          <Pressable
            onPress={() => void recheckPermission()}
            accessibilityRole="button"
            className="min-h-[52px] px-gutter-xl rounded-full bg-surface-container-high items-center justify-center"
            style={({ pressed }) =>
              pressed
                ? { backgroundColor: THEME_COLORS.surfaceContainerHighest }
                : undefined
            }
          >
            <Text className="font-label text-label-lg text-on-surface">
              Try again
            </Text>
          </Pressable>
        </View>
      </ScrollView>
    </View>
  );
}

function StepRow({
  number,
  text,
}: {
  number: number;
  text: string;
}): React.JSX.Element {
  return (
    <View className="flex-row items-center gap-gutter-md">
      <View className="w-7 h-7 rounded-full bg-secondary-container items-center justify-center shrink-0">
        <Text className="font-label text-label-md text-primary">{number}</Text>
      </View>
      <Text className="flex-1 font-body text-body-md text-on-surface">
        {text}
      </Text>
    </View>
  );
}
