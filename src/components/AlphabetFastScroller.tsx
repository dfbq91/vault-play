import React, { useCallback, useMemo, useRef, useState } from "react";
import { StyleSheet, Text, View, type LayoutChangeEvent } from "react-native";
import * as Haptics from "expo-haptics";
import { Gesture, GestureDetector } from "react-native-gesture-handler";
import Animated, {
  useAnimatedStyle,
  useSharedValue,
  withTiming,
} from "react-native-reanimated";
import { scheduleOnRN } from "react-native-worklets";
import { useThemeColors } from "../state/ThemeContext";
import {
  buildAlphabetSections,
  type AlphabetSection,
} from "../utils/uiHelpers";

export { buildAlphabetSections, type AlphabetSection };
export const FAST_SCROLLER_MIN_ITEMS = 40;

const styles = StyleSheet.create({
  overlay: {
    position: "absolute",
    top: 16,
    bottom: 16,
    right: 2,
    width: 30,
    justifyContent: "center",
    alignItems: "center",
    zIndex: 20,
  },
  rail: {
    width: 24,
    paddingVertical: 6,
    borderRadius: 9999,
    alignItems: "center",
    justifyContent: "space-between",
  },
  letter: {
    fontFamily: "RedHatMono_500Medium",
    fontSize: 10,
    lineHeight: 14,
    textAlign: "center",
  },
  letterActive: {
    fontFamily: "Commissioner_600SemiBold",
  },
  bubble: {
    position: "absolute",
    right: 36,
    width: 48,
    height: 48,
    borderRadius: 24,
    alignItems: "center",
    justifyContent: "center",
    elevation: 6,
  },
  bubbleText: {
    fontFamily: "RedHatDisplay_700Bold",
    fontSize: 22,
    lineHeight: 26,
  },
});

export interface AlphabetFastScrollerProps {
  sections: AlphabetSection[];
  visible: boolean;
  onJumpToIndex: (index: number) => void;
}

/**
 * Compact right-edge A–Z fast-scroll scrubber for large libraries (40+ items).
 * Shows a floating teal letter indicator while dragging and fires light
 * selection haptics on each letter change for instant one-handed navigation.
 */
export const AlphabetFastScroller = React.memo(function AlphabetFastScroller({
  sections,
  visible,
  onJumpToIndex,
}: AlphabetFastScrollerProps): React.JSX.Element | null {
  const colors = useThemeColors();
  const [activeLetter, setActiveLetter] = useState<string | null>(null);
  const railHeightSV = useSharedValue(0);
  const bubbleOpacitySV = useSharedValue(0);
  const bubbleYSV = useSharedValue(0);
  const lastBucketIdxRef = useRef(-1);

  const handleRailLayout = useCallback(
    (event: LayoutChangeEvent) => {
      railHeightSV.value = event.nativeEvent.layout.height;
    },
    [railHeightSV]
  );

  const selectBucketIndex = useCallback(
    (bucketIdx: number) => {
      if (bucketIdx < 0 || bucketIdx >= sections.length) return;
      if (bucketIdx === lastBucketIdxRef.current) return;
      lastBucketIdxRef.current = bucketIdx;
      const section = sections[bucketIdx]!;
      setActiveLetter(section.letter);
      void Haptics.selectionAsync().catch(() => {});
      onJumpToIndex(section.index);
    },
    [sections, onJumpToIndex]
  );

  const clearSelection = useCallback(() => {
    lastBucketIdxRef.current = -1;
    setActiveLetter(null);
  }, []);

  const sectionCount = sections.length;

  const gesture = useMemo(() => {
    const pan = Gesture.Pan()
      .minDistance(0)
      .onBegin((event) => {
        "worklet";
        const h = railHeightSV.value;
        if (h <= 0 || sectionCount === 0) return;
        const clampedY = Math.max(0, Math.min(h, event.y));
        const idx = Math.min(
          sectionCount - 1,
          Math.max(0, Math.floor((clampedY / h) * sectionCount))
        );
        bubbleYSV.value = Math.max(0, Math.min(h - 48, clampedY - 24));
        bubbleOpacitySV.value = withTiming(1, { duration: 90 });
        scheduleOnRN(selectBucketIndex, idx);
      })
      .onUpdate((event) => {
        "worklet";
        const h = railHeightSV.value;
        if (h <= 0 || sectionCount === 0) return;
        const clampedY = Math.max(0, Math.min(h, event.y));
        const idx = Math.min(
          sectionCount - 1,
          Math.max(0, Math.floor((clampedY / h) * sectionCount))
        );
        bubbleYSV.value = Math.max(0, Math.min(h - 48, clampedY - 24));
        scheduleOnRN(selectBucketIndex, idx);
      })
      .onFinalize(() => {
        "worklet";
        bubbleOpacitySV.value = withTiming(0, { duration: 140 });
        scheduleOnRN(clearSelection);
      });

    return pan;
  }, [
    railHeightSV,
    bubbleOpacitySV,
    bubbleYSV,
    sectionCount,
    selectBucketIndex,
    clearSelection,
  ]);

  const bubbleStyle = useAnimatedStyle(() => ({
    opacity: bubbleOpacitySV.value,
    transform: [{ translateY: bubbleYSV.value }],
  }));

  if (!visible || sections.length < 2) {
    return null;
  }

  return (
    <View pointerEvents="box-none" style={styles.overlay}>
      <GestureDetector gesture={gesture}>
        <View
          onLayout={handleRailLayout}
          accessibilityLabel="Alphabet fast scroll"
          style={[styles.rail, { backgroundColor: colors.fastScrollerRailBg }]}
        >
          {sections.map((section) => {
            const isSelected = activeLetter === section.letter;
            return (
              <Text
                key={section.letter}
                style={[
                  styles.letter,
                  { color: colors.onSurfaceVariant },
                  isSelected && [styles.letterActive, { color: colors.primary }],
                ]}
              >
                {section.letter}
              </Text>
            );
          })}
          <Animated.View
            pointerEvents="none"
            style={[
              styles.bubble,
              { backgroundColor: colors.primary },
              bubbleStyle,
            ]}
          >
            <Text style={[styles.bubbleText, { color: colors.onPrimary }]}>
              {activeLetter ?? ""}
            </Text>
          </Animated.View>
        </View>
      </GestureDetector>
    </View>
  );
});
