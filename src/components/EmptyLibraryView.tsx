import React from "react";
import { ActivityIndicator, Pressable, Text, View } from "react-native";
import type { ScanProgressInfo } from "../scanner";
import { THEME_COLORS } from "../theme/tokens";
import { formatCheckedFolders } from "../utils/format";
import { MaterialSymbol } from "./MaterialSymbol";

export interface EmptyLibraryViewProps {
  checkedFolders: string[];
  isScanning: boolean;
  scanProgress?: ScanProgressInfo | null;
  onScanAgain: () => void;
  onChooseFolder: () => void;
}

/**
 * Empty library view (SPEC.md lines 182-187 & Stitch Empty Library Light),
 * upgraded with a dedicated live scanning state during initial scans so users
 * see active progress instead of a misleading "No music files found" error.
 */
export function EmptyLibraryView({
  checkedFolders,
  isScanning,
  scanProgress,
  onScanAgain,
  onChooseFolder,
}: EmptyLibraryViewProps): React.JSX.Element {
  if (isScanning) {
    const ratio =
      scanProgress && scanProgress.total > 0
        ? Math.max(0.05, Math.min(1, scanProgress.parsed / scanProgress.total))
        : null;

    return (
      <View className="flex-1 px-page-margin py-gutter-xl items-center justify-center gap-gutter-lg">
        <View className="w-20 h-20 rounded-full bg-secondary-container items-center justify-center">
          <ActivityIndicator size="large" color={THEME_COLORS.primary} />
        </View>

        <View className="items-center gap-gutter-sm max-w-[300px]">
          <Text className="font-headline text-headline-lg text-on-surface text-center">
            Scanning device folders
          </Text>
          <Text
            className="font-body text-body-md text-on-surface-variant text-center"
            style={{ fontVariant: ["tabular-nums"] }}
          >
            {scanProgress && scanProgress.total > 0
              ? `Reading tags for ${scanProgress.parsed} of ${scanProgress.total} audio files...`
              : "Looking for MP3, FLAC, AAC, WAV, and OGG/Opus files on your device..."}
          </Text>
        </View>

        {ratio !== null ? (
          <View className="w-full max-w-[260px] h-1.5 rounded-full bg-surface-container-highest overflow-hidden">
            <View
              className="h-full rounded-full bg-primary"
              style={{
                width: "100%",
                transformOrigin: "left",
                transform: [{ scaleX: ratio }],
              }}
            />
          </View>
        ) : null}

        <View className="w-full max-w-[320px] flex-row items-center gap-gutter-md p-gutter-md rounded-md bg-surface-container-low border border-outline-variant">
          <View className="w-10 h-10 rounded bg-surface-container items-center justify-center shrink-0">
            <MaterialSymbol
              name="folder_open"
              size={22}
              color={THEME_COLORS.primary}
            />
          </View>
          <View className="flex-1 min-w-0">
            <Text className="font-title text-label-lg text-on-surface">
              Folders checked
            </Text>
            <Text
              numberOfLines={2}
              className="font-mono text-mono-sm text-on-surface-variant"
            >
              {formatCheckedFolders(checkedFolders)}
            </Text>
          </View>
        </View>
      </View>
    );
  }

  return (
    <View className="flex-1 px-page-margin py-gutter-xl items-center justify-center gap-gutter-lg">
      <View className="w-20 h-20 rounded-full bg-surface-container items-center justify-center">
        <MaterialSymbol
          name="library_music"
          size={36}
          color={THEME_COLORS.primary}
        />
      </View>

      <View className="items-center gap-gutter-sm max-w-[300px]">
        <Text className="font-headline text-headline-lg text-on-surface text-center">
          No music files found
        </Text>
        <Text className="font-body text-body-md text-on-surface-variant text-center">
          Copy MP3, FLAC, AAC, or WAV files into your device&apos;s Music or
          Downloads folder, then scan again.
        </Text>
      </View>

      {/* Folders checked card */}
      <View className="w-full max-w-[320px] flex-row items-center gap-gutter-md p-gutter-md rounded-md bg-surface-container-low border border-outline-variant">
        <View className="w-10 h-10 rounded bg-surface-container items-center justify-center shrink-0">
          <MaterialSymbol
            name="folder_open"
            size={22}
            color={THEME_COLORS.primary}
          />
        </View>
        <View className="flex-1 min-w-0">
          <Text className="font-title text-label-lg text-on-surface">
            Folders checked
          </Text>
          <Text
            numberOfLines={2}
            className="font-mono text-mono-sm text-on-surface-variant"
          >
            {formatCheckedFolders(checkedFolders)}
          </Text>
        </View>
      </View>

      {/* Primary & secondary CTAs (>= 48 dp) */}
      <View className="w-full max-w-[320px] gap-gutter-sm pt-gutter-xs">
        <Pressable
          onPress={onScanAgain}
          disabled={isScanning}
          accessibilityRole="button"
          className="flex-row items-center justify-center gap-gutter-sm min-h-[48px] px-gutter-xl rounded-full bg-primary"
          style={({ pressed }) =>
            pressed
              ? { backgroundColor: THEME_COLORS.primaryContainer }
              : undefined
          }
        >
          <MaterialSymbol
            name="refresh"
            size={20}
            color={THEME_COLORS.onPrimary}
          />
          <Text className="font-label text-label-lg text-on-primary">
            Scan device again
          </Text>
        </Pressable>

        <Pressable
          onPress={onChooseFolder}
          accessibilityRole="button"
          className="flex-row items-center justify-center gap-gutter-sm min-h-[48px] px-gutter-xl rounded-full bg-surface-container-high"
          style={({ pressed }) =>
            pressed
              ? { backgroundColor: THEME_COLORS.surfaceContainerHighest }
              : undefined
          }
        >
          <MaterialSymbol
            name="create_new_folder"
            size={20}
            color={THEME_COLORS.primary}
          />
          <Text className="font-label text-label-lg text-on-surface">
            Choose folder
          </Text>
        </Pressable>
      </View>
    </View>
  );
}
