// The user's hand on the phone (CHANGES 2026-11-22): the cards fanned along the bottom of the
// table, turning a little from the middle out. Cards that can be played stand up; when one leaves,
// the rest close up; dealt cards fly in from the dealer.
//
// A card is played by swiping it up, like pushing it onto the table: it follows the finger and
// goes once it is pulled past about a third of its height (or flicked up); a shorter pull springs
// back. A tap nudges a playable card and shows "Swipe up to play"; a card that can't be played
// shakes. One pan for the whole hand (one detector per card costs a lot in dev builds, ADR 0047):
// it finds the card under the finger from the fan's layout. Screen readers play a card with the
// usual double tap.
//
// Layers per card: where it sits in the fan (a CSS transition), how it arrived (a one-off
// flight), its turn and lift (a CSS transition), and the drag (a shared value).
import { useEffect, useState, type ReactNode } from 'react';
import { View } from 'react-native';
import { GestureDetector, usePanGesture } from 'react-native-gesture-handler';
import Animated, {
  useAnimatedStyle,
  useSharedValue,
  withDelay,
  withSequence,
  withSpring,
  withTiming,
  type SharedValue,
} from 'react-native-reanimated';
import { scheduleOnRN } from 'react-native-worklets';

import { Text } from '@/components/text';
import { CSS_EASE_OUT, haptic } from '@/theme/motion';
import { fanLayout } from '@pingdost/games';
import { gameBoardColors } from '@pingdost/ui-tokens';

import { Flash, Fly, type FlyFrom } from './motion';

/** Where a played card left the hand (its centre in the table, and its turn). */
export interface HandOrigin {
  x: number;
  y: number;
  rotate: number;
}

export interface HandItem {
  id: string | number;
  label: string;
  /** It can be played now (it stands up). */
  ok: boolean;
  /** It can't be played (not playable, or not the user's turn). */
  disabled: boolean;
  /** Play it; `from` is where it left the hand. */
  onPress: (from: HandOrigin) => void;
  /** The card itself. */
  face: ReactNode;
  /** It is arriving now: from where (relative to its place) and after how long. */
  enter?: { from: FlyFrom; delay: number } | null;
}

const BACK = { duration: 300, dampingRatio: 0.8 } as const;

function DragLayer({
  id,
  held,
  dragX,
  dragY,
  children,
}: {
  id: string | number;
  held: SharedValue<string | number | null>;
  dragX: SharedValue<number>;
  dragY: SharedValue<number>;
  children: ReactNode;
}) {
  const style = useAnimatedStyle(() => {
    const on = held.get() === id;
    const y = on ? dragY.get() : 0;
    return {
      transform: [
        { translateX: on ? dragX.get() : 0 },
        { translateY: y },
        { scale: on ? 1 + Math.min(0.1, Math.max(0, -y) / 500) : 1 },
      ],
    };
  });
  return <Animated.View style={style}>{children}</Animated.View>;
}

export function HandFan({
  items,
  left,
  top,
  width,
  cardWidth,
  cardHeight,
  moves,
  dark,
  duration,
}: {
  items: readonly HandItem[];
  /** The fan's box in the table. */
  left: number;
  top: number;
  width: number;
  cardWidth: number;
  cardHeight: number;
  moves: boolean;
  dark: boolean;
  /** One card's flight. */
  duration: number;
}) {
  const { felt } = gameBoardColors(dark);
  const fan = fanLayout(items.length, width, cardWidth);
  const lift = cardWidth * 0.24;
  // Room above the cards for the lift and the start of a swipe.
  const pad = lift + 10;
  const held = useSharedValue<string | number | null>(null);
  const moved = useSharedValue(false);
  const sent = useSharedValue(false);
  const dragX = useSharedValue(0);
  const dragY = useSharedValue(0);
  const [raised, setRaised] = useState<string | number | null>(null);
  const [hint, setHint] = useState(0);
  useEffect(() => {
    if (hint === 0) return;
    const timer = setTimeout(() => setHint(0), 1800);
    return () => clearTimeout(timer);
  }, [hint]);

  // The fan's layout as plain numbers for the gesture (it runs on the UI thread).
  const ids = items.map((item) => item.id);
  const lefts = fan.map((spot) => spot.left);
  const tops = fan.map((spot, i) => spot.top + pad - (items[i]!.ok ? lift : 0));
  const playable = items.map((item) => item.ok && !item.disabled);
  const threshold = cardHeight * 0.32;

  const originOf = (index: number, dx: number, dy: number): HandOrigin => {
    const spot = fan[index]!;
    return {
      x: left + spot.left + cardWidth / 2 + dx,
      y: top + spot.top - lift + cardHeight / 2 + dy,
      rotate: spot.rotate,
    };
  };
  const play = (id: string | number, dx: number, dy: number) => {
    const index = items.findIndex((item) => item.id === id);
    const item = items[index];
    if (!item || item.disabled) return;
    haptic('light');
    item.onPress(originOf(index, dx, dy));
  };
  const tapped = (id: string | number) => {
    const item = items.find((entry) => entry.id === id);
    if (!item) return;
    haptic('selection');
    if (item.ok) setHint((n) => n + 1);
  };

  const pan = usePanGesture({
    minDistance: 6,
    onBegin: (event) => {
      'worklet';
      let found = -1;
      for (let i = lefts.length - 1; i >= 0; i--) {
        const x = lefts[i]!;
        const y = tops[i]!;
        if (event.x >= x && event.x <= x + cardWidth && event.y >= y && event.y <= y + cardHeight) {
          found = i;
          break;
        }
      }
      moved.set(false);
      sent.set(false);
      dragX.set(0);
      dragY.set(0);
      held.set(found >= 0 ? ids[found]! : null);
    },
    onActivate: () => {
      'worklet';
      moved.set(true);
      const id = held.get();
      if (id !== null) scheduleOnRN(setRaised, id);
    },
    onUpdate: (event) => {
      'worklet';
      const id = held.get();
      if (id === null) return;
      const can = playable[ids.indexOf(id)] ?? false;
      // A playable card follows the finger up; anything else barely moves.
      dragX.set(event.translationX * (can ? 0.35 : 0.08));
      dragY.set(
        event.translationY < 0 ? event.translationY * (can ? 1 : 0.1) : event.translationY * 0.15,
      );
    },
    onDeactivate: (event) => {
      'worklet';
      const id = held.get();
      if (id === null || !(playable[ids.indexOf(id)] ?? false)) return;
      const far = event.translationY < -threshold;
      const flick = event.velocityY < -650 && event.translationY < -16;
      if (far || flick) {
        sent.set(true);
        scheduleOnRN(play, id, dragX.get(), dragY.get());
      }
    },
    onFinalize: () => {
      'worklet';
      const id = held.get();
      if (id === null) return;
      if (!moved.get()) {
        const can = playable[ids.indexOf(id)] ?? false;
        // A tap: a playable card hops up a little (swipe it); any other card shakes.
        if (can) {
          dragY.set(withSequence(withTiming(-14, { duration: 110 }), withSpring(0, BACK)));
        } else {
          dragX.set(
            withSequence(
              withTiming(-5, { duration: 50 }),
              withTiming(5, { duration: 70 }),
              withTiming(0, { duration: 50 }),
            ),
          );
        }
        scheduleOnRN(tapped, id);
        return;
      }
      // A played card leaves the hand with this render; one that stays (a wild waiting for its
      // color) goes back after a moment. Anything else springs back now.
      const wait = sent.get() ? 450 : 0;
      dragX.set(withDelay(wait, moves ? withSpring(0, BACK) : withTiming(0, { duration: 0 })));
      dragY.set(withDelay(wait, moves ? withSpring(0, BACK) : withTiming(0, { duration: 0 })));
    },
  });

  return (
    <GestureDetector gesture={pan}>
      <Animated.View
        style={{
          position: 'absolute',
          left,
          top: top - pad,
          width,
          height: cardHeight + pad + cardWidth * 0.3,
        }}
      >
        {hint > 0 && (
          <Flash
            key={hint}
            run={moves}
            duration={1700}
            style={{ position: 'absolute', left: 0, right: 0, top: -26, alignItems: 'center' }}
          >
            <View
              style={{
                paddingHorizontal: 10,
                paddingVertical: 3,
                borderRadius: 10,
                backgroundColor: felt.seat,
              }}
            >
              <Text style={{ color: felt.ink }} className="text-xs font-bold">
                Swipe up to play
              </Text>
            </View>
          </Flash>
        )}
        {items.map((item, i) => {
          const spot = fan[i]!;
          return (
            <Animated.View
              key={item.id}
              style={{
                position: 'absolute',
                left: 0,
                top: 0,
                zIndex: raised === item.id ? 20 : 0,
                transform: [{ translateX: spot.left }, { translateY: spot.top + pad }],
                ...(moves
                  ? {
                      transitionProperty: 'transform',
                      transitionDuration: 220,
                      transitionTimingFunction: CSS_EASE_OUT,
                    }
                  : null),
              }}
            >
              <Fly
                from={item.enter?.from ?? { x: 0, y: 0 }}
                run={moves && !!item.enter}
                duration={duration}
                delay={item.enter?.delay ?? 0}
              >
                <Animated.View
                  style={{
                    transform: [
                      { rotate: `${spot.rotate}deg` },
                      { translateY: item.ok ? -lift : 0 },
                    ],
                    ...(moves
                      ? {
                          transitionProperty: 'transform',
                          transitionDuration: 160,
                          transitionTimingFunction: CSS_EASE_OUT,
                        }
                      : null),
                  }}
                >
                  <DragLayer id={item.id} held={held} dragX={dragX} dragY={dragY}>
                    <View
                      accessible
                      accessibilityRole="button"
                      accessibilityLabel={item.label}
                      accessibilityHint={item.ok ? 'Swipe up to play it' : undefined}
                      accessibilityState={{ disabled: item.disabled }}
                      accessibilityActions={item.disabled ? [] : [{ name: 'activate' }]}
                      onAccessibilityAction={(event) => {
                        if (event.nativeEvent.actionName === 'activate') play(item.id, 0, 0);
                      }}
                    >
                      {item.face}
                    </View>
                  </DragLayer>
                </Animated.View>
              </Fly>
            </Animated.View>
          );
        })}
      </Animated.View>
    </GestureDetector>
  );
}
