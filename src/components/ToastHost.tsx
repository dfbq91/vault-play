import React, { useEffect } from "react";
import { Pressable, Text, View } from "react-native";
import Animated, {
  Easing,
  useAnimatedStyle,
  useSharedValue,
  withTiming,
} from "react-native-reanimated";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { useActiveSongId } from "../state/PlaybackContext";
import { useToastState } from "../state/ToastContext";

/**
 * Floating toast banner docked cleanly above the Mini-player (when active)
 * or bottom safe area, supporting 48 dp Undo actions for queue additions.
 */
export function ToastHost(): React.JSX.Element | null {
  const toast = useToastState();
  const activeSongId = useActiveSongId();
  const insets = useSafeAreaInsets();

  const opacity = useSharedValue(0);
  const translateY = useSharedValue(14);

  useEffect(() => {
    if (toast) {
      opacity.value = 0;
      translateY.value = 14;
      opacity.value = withTiming(1, {
        duration: 150,
        easing: Easing.out(Easing.cubic),
      });
      translateY.value = withTiming(0, {
        duration: 180,
        easing: Easing.bezier(0.2, 0, 0, 1),
      });
    }
  }, [toast?.id, opacity, translateY]);

  const animStyle = useAnimatedStyle(() => ({
    opacity: opacity.value,
    transform: [{ translateY: translateY.value }],
  }));

  if (!toast) {
    return null;
  }

  const bottomOffset = activeSongId
    ? Math.max(insets.bottom, 6) + 78
    : Math.max(insets.bottom, 16) + 8;

  return (
    <Animated.View
      pointerEvents="box-none"
      className="absolute left-page-margin right-page-margin z-50"
      style={[{ bottom: bottomOffset }, animStyle]}
    >
      <View className="flex-row items-center justify-between gap-gutter-md min-h-[52px] pl-gutter-lg pr-gutter-sm py-gutter-xs rounded-full bg-inverse-surface shadow-md">
        <Text
          numberOfLines={2}
          className="flex-1 font-label text-label-lg text-inverse-on-surface"
        >
          {toast.message}
        </Text>
        {toast.actionLabel && toast.onAction ? (
          <Pressable
            onPress={toast.onAction}
            accessibilityRole="button"
            className="min-h-[48px] min-w-[56px] px-gutter-md rounded-full items-center justify-center"
          >
            <Text className="font-label text-label-lg text-inverse-primary">
              {toast.actionLabel}
            </Text>
          </Pressable>
        ) : null}
      </View>
    </Animated.View>
  );
}
