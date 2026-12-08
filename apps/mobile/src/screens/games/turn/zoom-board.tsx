// A square window that zooms and moves a board (Dots and Boxes above 6 by 6; CHANGES 2026-12-08).
// The board is drawn at the window's size and scaled on the UI thread: two fingers pinch around
// their midpoint (and move the board as they go), one finger moves a zoomed board, and a tap
// comes back in the board's own coordinates, so the board itself takes no touches. Buttons zoom
// in, out and back to the whole board for anyone who can't pinch. A screen reader gets the plain
// board instead (`useScreenReader`): its swipes would fight the gestures.
import { useEffect, useState, type ReactNode } from 'react';
import { AccessibilityInfo, View } from 'react-native';
import {
  GestureDetector,
  usePanGesture,
  usePinchGesture,
  useSimultaneousGestures,
  useTapGesture,
} from 'react-native-gesture-handler';
import Animated, { useAnimatedStyle, useSharedValue, withTiming } from 'react-native-reanimated';
import { scheduleOnRN } from 'react-native-worklets';

import { ShrinkIcon, ZoomInIcon, ZoomOutIcon } from '@/components/icon';
import { IconButton } from '@/components/icon-button';
import { EASE_OUT, useMotion } from '@/theme/motion';

/** How much one press of Zoom in (or out) scales the board. */
const STEP = 1.6;

export function useScreenReader(): boolean {
  const [on, setOn] = useState(false);
  useEffect(() => {
    void AccessibilityInfo.isScreenReaderEnabled().then(setOn);
    const subscription = AccessibilityInfo.addEventListener('screenReaderChanged', setOn);
    return () => subscription.remove();
  }, []);
  return on;
}

interface ZoomBoardProps {
  /** The window's side; the board inside is drawn at this size. */
  size: number;
  /** The closest zoom (1 shows the whole board). */
  maxScale: number;
  /** A new value shows the whole board again (a new game, another board size). */
  resetKey: string | number;
  /** A tap, at (x, y) on the unscaled board. */
  onTap: (x: number, y: number) => void;
  children: ReactNode;
}

export function ZoomBoard({ size, maxScale, resetKey, onTap, children }: ZoomBoardProps) {
  const { moves } = useMotion();
  // The board's place: screen = (x, y) + scale × board point (transform origin top left).
  const scale = useSharedValue(1);
  const x = useSharedValue(0);
  const y = useSharedValue(0);
  const startScale = useSharedValue(1);
  const startPinch = useSharedValue(1);
  const startX = useSharedValue(0);
  const startY = useSharedValue(0);
  /** The board point under the pinching fingers. */
  const focusX = useSharedValue(0);
  const focusY = useSharedValue(0);
  /** A pinch happened during this touch: its fingers lifting is not a tap. */
  const pinched = useSharedValue(false);

  useEffect(() => {
    scale.set(1);
    x.set(0);
    y.set(0);
  }, [resetKey, scale, x, y]);

  /** Keeps the board covering the window: no empty edge shows past it. */
  const clamp = (offset: number, s: number) => {
    'worklet';
    return Math.min(0, Math.max(size * (1 - s), offset));
  };

  const pinch = usePinchGesture({
    onActivate: (event) => {
      'worklet';
      pinched.set(true);
      const s = scale.get();
      startScale.set(s);
      startPinch.set(event.scale);
      focusX.set((event.focalX - x.get()) / s);
      focusY.set((event.focalY - y.get()) / s);
    },
    onUpdate: (event) => {
      'worklet';
      const s = Math.min(
        maxScale,
        Math.max(1, (startScale.get() * event.scale) / startPinch.get()),
      );
      scale.set(s);
      x.set(clamp(event.focalX - focusX.get() * s, s));
      y.set(clamp(event.focalY - focusY.get() * s, s));
    },
  });
  const pan = usePanGesture({
    maxPointers: 1,
    minDistance: 8,
    onBegin: () => {
      'worklet';
      startX.set(x.get());
      startY.set(y.get());
    },
    onUpdate: (event) => {
      'worklet';
      const s = scale.get();
      x.set(clamp(startX.get() + event.translationX, s));
      y.set(clamp(startY.get() + event.translationY, s));
    },
  });
  const tap = useTapGesture({
    maxDistance: 10,
    onBegin: () => {
      'worklet';
      pinched.set(false);
    },
    onActivate: (event) => {
      'worklet';
      if (pinched.get()) return;
      const s = scale.get();
      scheduleOnRN(onTap, (event.x - x.get()) / s, (event.y - y.get()) / s);
    },
  });
  const gestures = useSimultaneousGestures(pinch, pan, tap);

  const style = useAnimatedStyle(() => ({
    transform: [{ translateX: x.get() }, { translateY: y.get() }, { scale: scale.get() }],
  }));

  /** Zooms to `next`, keeping the window's centre where it is. */
  const zoomTo = (next: number) => {
    const from = scale.get();
    const s = Math.min(maxScale, Math.max(1, next));
    const centre = size / 2;
    const toX = clamp(centre - ((centre - x.get()) / from) * s, s);
    const toY = clamp(centre - ((centre - y.get()) / from) * s, s);
    const to = (value: number) =>
      moves ? withTiming(value, { duration: 240, easing: EASE_OUT }) : value;
    scale.set(to(s));
    x.set(to(toX));
    y.set(to(toY));
  };

  return (
    <View style={{ width: size, height: size }}>
      <GestureDetector gesture={gestures}>
        <View
          collapsable={false}
          style={{ width: size, height: size, borderRadius: 20, overflow: 'hidden' }}
        >
          <Animated.View
            style={[{ width: size, height: size, transformOrigin: 'left top' }, style]}
          >
            {children}
          </Animated.View>
        </View>
      </GestureDetector>
      <View pointerEvents="box-none" style={{ position: 'absolute', right: 8, bottom: 8, gap: 8 }}>
        <IconButton
          icon={ZoomInIcon}
          label="Zoom in"
          variant="surface"
          size={36}
          onPress={() => zoomTo(scale.get() * STEP)}
        />
        <IconButton
          icon={ZoomOutIcon}
          label="Zoom out"
          variant="surface"
          size={36}
          onPress={() => zoomTo(scale.get() / STEP)}
        />
        <IconButton
          icon={ShrinkIcon}
          label="Show the whole board"
          variant="surface"
          size={36}
          onPress={() => zoomTo(1)}
        />
      </View>
    </View>
  );
}
