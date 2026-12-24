import React, { useMemo } from "react";
import { StyleSheet, Text, View } from "react-native";
import * as Haptics from "expo-haptics";
import { Gesture, GestureDetector } from "react-native-gesture-handler";
import Animated, {
  Easing,
  useAnimatedStyle,
  useSharedValue,
  withTiming,
} from "react-native-reanimated";
import { scheduleOnRN } from "react-native-worklets";
import type { MaterialSymbolName } from "../theme/materialSymbolsPaths";
import { MaterialSymbol } from "./MaterialSymbol";

export interface SwipeActionRowProps {
  direction: "right" | "left";
  threshold?: number;
  maxDrag?: number;
  enabled?: boolean;
  height: number;
  borderRadius?: number;
  backdropColor: string;
  backdropIcon: MaterialSymbolName;
  backdropIconColor: string;
  backdropLabel: string;
  backdropLabelColor: string;
  onCommit: () => void;
  children: React.ReactNode;
}

const SNAP_BACK_CONFIG = {
  duration: 150,
  easing: Easing.out(Easing.cubic),
};

const styles = StyleSheet.create({
  outer: {
    overflow: "hidden",
    backgroundColor: "transparent",
  },
  backdrop: {
    ...StyleSheet.absoluteFill,
    flexDirection: "row",
    alignItems: "center",
    paddingHorizontal: 16,
    gap: 8,
  },
  backdropRight: {
    justifyContent: "flex-start",
  },
  backdropLeft: {
    justifyContent: "flex-end",
  },
  backdropLabel: {
    fontFamily: "Commissioner_600SemiBold",
    fontSize: 14,
    lineHeight: 20,
  },
  foreground: {
    width: "100%",
  },
});

function fireThresholdHaptic(): void {
  void Haptics.selectionAsync().catch(() => {});
}

/**
 * Lightweight single-direction UI-thread swipe action wrapper replacing
 * `ReanimatedSwipeable` in scrolling lists (1 Pan gesture + 2 SharedValues
 * instead of 2 GestureDetectors + 8 SharedValues + measure() worklets).
 */
export const SwipeActionRow = React.memo(function SwipeActionRow({
  direction,
  threshold = 56,
  maxDrag = 112,
  enabled = true,
  height,
  borderRadius = 12,
  backdropColor,
  backdropIcon,
  backdropIconColor,
  backdropLabel,
  backdropLabelColor,
  onCommit,
  children,
}: SwipeActionRowProps): React.JSX.Element {
  const translateX = useSharedValue(0);
  const crossedThreshold = useSharedValue(false);
  const isRight = direction === "right";

  const panGesture = useMemo(() => {
    const pan = Gesture.Pan()
      .enabled(enabled)
      .failOffsetY([-10, 10])
      .onUpdate((event) => {
        "worklet";
        const raw = isRight
          ? Math.max(0, Math.min(maxDrag, event.translationX / 1.4))
          : Math.min(0, Math.max(-maxDrag, event.translationX / 1.4));
        translateX.value = raw;
        const past = Math.abs(raw) >= threshold;
        if (past && !crossedThreshold.value) {
          crossedThreshold.value = true;
          scheduleOnRN(fireThresholdHaptic);
        } else if (!past && crossedThreshold.value) {
          crossedThreshold.value = false;
        }
      })
      .onEnd(() => {
        "worklet";
        const shouldCommit = Math.abs(translateX.value) >= threshold;
        crossedThreshold.value = false;
        translateX.value = withTiming(0, SNAP_BACK_CONFIG);
        if (shouldCommit) {
          scheduleOnRN(onCommit);
        }
      })
      .onFinalize((_event, success) => {
        "worklet";
        if (!success) {
          crossedThreshold.value = false;
          translateX.value = withTiming(0, SNAP_BACK_CONFIG);
        }
      });

    if (isRight) {
      return pan.activeOffsetX(14).failOffsetX(-10);
    }
    return pan.activeOffsetX(-14).failOffsetX(10);
  }, [enabled, isRight, maxDrag, threshold, onCommit, translateX, crossedThreshold]);

  const foregroundStyle = useAnimatedStyle(() => ({
    transform: [{ translateX: translateX.value }],
  }));

  const backdropStyle = useAnimatedStyle(() => {
    const dist = Math.abs(translateX.value);
    return {
      opacity: dist > 2 ? Math.min(1, dist / 24) : 0,
    };
  });

  return (
    <View style={[styles.outer, { height, borderRadius }]}>
      <Animated.View
        pointerEvents="none"
        style={[
          styles.backdrop,
          isRight ? styles.backdropRight : styles.backdropLeft,
          { backgroundColor: backdropColor, borderRadius },
          backdropStyle,
        ]}
      >
        <MaterialSymbol
          name={backdropIcon}
          size={20}
          color={backdropIconColor}
        />
        <Text style={[styles.backdropLabel, { color: backdropLabelColor }]}>
          {backdropLabel}
        </Text>
      </Animated.View>

      <GestureDetector gesture={panGesture}>
        <Animated.View style={[styles.foreground, foregroundStyle]}>
          {children}
        </Animated.View>
      </GestureDetector>
    </View>
  );
});
