import React, { useCallback, useEffect, useMemo } from "react";
import { StyleSheet, View, type LayoutChangeEvent } from "react-native";
import { Gesture, GestureDetector } from "react-native-gesture-handler";
import Animated, {
  useAnimatedStyle,
  useSharedValue,
  withTiming,
} from "react-native-reanimated";
import { scheduleOnRN } from "react-native-worklets";
import { useThemeColors } from "../state/ThemeContext";

export interface SeekBarProps {
  positionMs: number;
  durationMs: number;
  disabled?: boolean;
  onScrubStart?: () => void;
  /** Called at most once per changed display second while dragging. */
  onScrubChange?: (positionMs: number) => void;
  onSeekCommit: (positionMs: number) => void;
}

const THUMB_BASE_SIZE = 14;
const THUMB_ACTIVE_SCALE = 20 / THUMB_BASE_SIZE;

const styles = StyleSheet.create({
  touchArea: {
    width: "100%",
    minHeight: 48,
    justifyContent: "center",
  },
  rail: {
    width: "100%",
    height: 6,
    borderRadius: 9999,
    overflow: "hidden",
  },
  fill: {
    width: "100%",
    height: "100%",
    borderRadius: 9999,
    transformOrigin: "left",
  },
  thumb: {
    position: "absolute",
    width: THUMB_BASE_SIZE,
    height: THUMB_BASE_SIZE,
    borderRadius: THUMB_BASE_SIZE / 2,
    top: (48 - THUMB_BASE_SIZE) / 2,
    left: 0,
    elevation: 2,
  },
});

/**
 * 100% UI-thread Reanimated interactive seek bar with a full 48 dp touch
 * target height, GPU-accelerated scaleX fill, and expanding scrub thumb.
 * Only notifies JS when the displayed second changes during drag and on commit.
 */
export const SeekBar = React.memo(function SeekBar({
  positionMs,
  durationMs,
  disabled = false,
  onScrubStart,
  onScrubChange,
  onSeekCommit,
}: SeekBarProps): React.JSX.Element {
  const colors = useThemeColors();
  const barWidthSV = useSharedValue(0);
  const durationSV = useSharedValue(durationMs);
  const ratioSV = useSharedValue(
    durationMs > 0 ? Math.max(0, Math.min(1, positionMs / durationMs)) : 0
  );
  const isScrubbingSV = useSharedValue(false);
  const lastReportedSecSV = useSharedValue(-1);

  useEffect(() => {
    durationSV.value = durationMs;
    if (!isScrubbingSV.value) {
      ratioSV.value =
        durationMs > 0 ? Math.max(0, Math.min(1, positionMs / durationMs)) : 0;
    }
  }, [positionMs, durationMs, durationSV, ratioSV, isScrubbingSV]);

  const handleLayout = useCallback(
    (event: LayoutChangeEvent) => {
      barWidthSV.value = event.nativeEvent.layout.width;
    },
    [barWidthSV]
  );

  const emitScrubStart = useCallback(() => {
    onScrubStart?.();
  }, [onScrubStart]);

  const emitScrubChange = useCallback(
    (ms: number) => {
      onScrubChange?.(ms);
    },
    [onScrubChange]
  );

  const gesture = useMemo(() => {
    const pan = Gesture.Pan()
      .enabled(!disabled && durationMs > 0)
      .minDistance(0)
      .onBegin((event) => {
        "worklet";
        const width = barWidthSV.value;
        const dur = durationSV.value;
        if (width <= 0 || dur <= 0) return;
        isScrubbingSV.value = true;
        const ratio = Math.max(0, Math.min(1, event.x / width));
        ratioSV.value = ratio;
        const ms = Math.round(ratio * dur);
        lastReportedSecSV.value = Math.floor(ms / 1000);
        scheduleOnRN(emitScrubStart);
        scheduleOnRN(emitScrubChange, ms);
      })
      .onUpdate((event) => {
        "worklet";
        const width = barWidthSV.value;
        const dur = durationSV.value;
        if (width <= 0 || dur <= 0) return;
        const ratio = Math.max(0, Math.min(1, event.x / width));
        ratioSV.value = ratio;
        const ms = Math.round(ratio * dur);
        const sec = Math.floor(ms / 1000);
        if (sec !== lastReportedSecSV.value) {
          lastReportedSecSV.value = sec;
          scheduleOnRN(emitScrubChange, ms);
        }
      })
      .onEnd((event) => {
        "worklet";
        const width = barWidthSV.value;
        const dur = durationSV.value;
        isScrubbingSV.value = false;
        lastReportedSecSV.value = -1;
        if (width <= 0 || dur <= 0) return;
        const ratio = Math.max(0, Math.min(1, event.x / width));
        ratioSV.value = ratio;
        const ms = Math.round(ratio * dur);
        scheduleOnRN(onSeekCommit, ms);
      })
      .onFinalize((_event, success) => {
        "worklet";
        if (!success && isScrubbingSV.value) {
          isScrubbingSV.value = false;
          lastReportedSecSV.value = -1;
          const ms = Math.round(ratioSV.value * durationSV.value);
          scheduleOnRN(onSeekCommit, ms);
        }
      });

    return pan;
  }, [
    disabled,
    durationMs,
    barWidthSV,
    durationSV,
    ratioSV,
    isScrubbingSV,
    lastReportedSecSV,
    emitScrubStart,
    emitScrubChange,
    onSeekCommit,
  ]);

  const fillStyle = useAnimatedStyle(() => ({
    transform: [{ scaleX: ratioSV.value }],
  }));

  const thumbStyle = useAnimatedStyle(() => {
    const width = barWidthSV.value;
    if (width <= 0) {
      return { opacity: 0 };
    }
    const maxOffset = Math.max(0, width - THUMB_BASE_SIZE);
    const x = Math.max(
      0,
      Math.min(maxOffset, ratioSV.value * width - THUMB_BASE_SIZE / 2)
    );
    return {
      opacity: 1,
      transform: [
        { translateX: x },
        {
          scale: withTiming(isScrubbingSV.value ? THUMB_ACTIVE_SCALE : 1, {
            duration: 100,
          }),
        },
      ],
    };
  });

  return (
    <GestureDetector gesture={gesture}>
      <View
        onLayout={handleLayout}
        accessible
        accessibilityRole="adjustable"
        accessibilityLabel="Playback progress"
        style={styles.touchArea}
      >
        <View
          style={[
            styles.rail,
            { backgroundColor: colors.surfaceContainerHighest },
          ]}
        >
          <Animated.View
            style={[
              styles.fill,
              { backgroundColor: colors.primary },
              fillStyle,
            ]}
          />
        </View>
        <Animated.View
          pointerEvents="none"
          style={[
            styles.thumb,
            { backgroundColor: colors.primary },
            thumbStyle,
          ]}
        />
      </View>
    </GestureDetector>
  );
});
