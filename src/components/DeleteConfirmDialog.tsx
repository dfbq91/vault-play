import React from "react";
import { Modal, Pressable, Text, View } from "react-native";
import {
  useSongOverlayActions,
  useSongOverlayState,
} from "../state/SongOverlayContext";
import { useThemeColors } from "../state/ThemeContext";
import { formatDuration, formatFileSize } from "../utils/format";
import { ArtworkThumb } from "./ArtworkThumb";
import { MaterialSymbol } from "./MaterialSymbol";

/**
 * FR-6 Delete confirmation dialog (SPEC.md lines 224-229 & Stitch Delete Confirmation Dialog):
 * - Always shown before any physical file deletion (Rule #4)
 * - Exact title, body copy, preview card, Cancel, and error-filled Delete file CTA
 */
export function DeleteConfirmDialog(): React.JSX.Element {
  const { deleteSong, isDeleting } = useSongOverlayState();
  const { closeDeleteConfirm, handleConfirmDelete } = useSongOverlayActions();
  const colors = useThemeColors();

  return (
    <Modal
      visible={deleteSong !== null}
      transparent
      animationType="fade"
      statusBarTranslucent
      onRequestClose={closeDeleteConfirm}
    >
      <View
        className="flex-1 items-center justify-center px-gutter-lg"
        style={{ backgroundColor: colors.scrim }}
      >
        {deleteSong ? (
          <View className="w-full max-w-[380px] rounded-xl bg-surface-container-lowest p-gutter-xl gap-gutter-lg border border-outline-variant">
            {/* Warning icon + heading */}
            <View className="flex-row items-start gap-gutter-md">
              <View className="w-12 h-12 rounded-full bg-error-container items-center justify-center shrink-0">
                <MaterialSymbol
                  name="delete_forever"
                  size={24}
                  color={colors.error}
                />
              </View>
              <View className="flex-1 gap-gutter-xs">
                <Text className="font-headline text-headline-md text-on-surface">
                  Delete song from device?
                </Text>
                <Text className="font-body text-body-md text-on-surface-variant">
                  This permanently removes the audio file from your device
                  storage and cannot be undone.
                </Text>
              </View>
            </View>

            {/* File preview card */}
            <View className="flex-row items-center gap-gutter-md p-gutter-md rounded-md bg-surface-container-low border border-outline-variant">
              <ArtworkThumb uri={deleteSong.artworkUri} size={48} />
              <View className="flex-1 min-w-0">
                <Text
                  numberOfLines={1}
                  className="font-title text-title-md text-on-surface"
                >
                  {deleteSong.title}
                </Text>
                <Text
                  numberOfLines={1}
                  className="font-body text-body-md text-on-surface-variant"
                  style={{ fontVariant: ["tabular-nums"] }}
                >
                  {deleteSong.artist} · {formatDuration(deleteSong.durationMs)}
                </Text>
                <Text
                  numberOfLines={1}
                  className="font-mono text-mono-sm text-on-surface-variant"
                  style={{ fontVariant: ["tabular-nums"] }}
                >
                  {deleteSong.filePath} ·{" "}
                  {formatFileSize(deleteSong.fileSizeBytes)}
                </Text>
              </View>
            </View>

            {/* Actions (>= 48 dp) */}
            <View className="flex-row gap-gutter-md">
              <Pressable
                onPress={closeDeleteConfirm}
                disabled={isDeleting}
                accessibilityRole="button"
                className="flex-1 min-h-[48px] px-gutter-lg rounded-full bg-surface-container-high items-center justify-center"
                style={({ pressed }) =>
                  pressed
                    ? { backgroundColor: colors.surfaceContainerHighest }
                    : undefined
                }
              >
                <Text className="font-label text-label-lg text-on-surface">
                  Cancel
                </Text>
              </Pressable>

              <Pressable
                onPress={() => void handleConfirmDelete()}
                disabled={isDeleting}
                accessibilityRole="button"
                className="flex-1 min-h-[48px] px-gutter-lg rounded-full bg-error items-center justify-center"
                style={({ pressed }) =>
                  pressed
                    ? { backgroundColor: colors.onErrorContainer }
                    : undefined
                }
              >
                <Text className="font-label text-label-lg text-on-error">
                  {isDeleting ? "Deleting..." : "Delete file"}
                </Text>
              </Pressable>
            </View>
          </View>
        ) : null}
      </View>
    </Modal>
  );
}
