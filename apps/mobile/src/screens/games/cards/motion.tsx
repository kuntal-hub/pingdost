// Card motion on the phone (CHANGES 2026-11-22): a card flies from where it came from (a seat,
// the deck) to where it lands, a finished trick slides to its winner, a card turns over, the
// player whose turn it is glows, a short note pops up, and a winner gets confetti. Transform and
// opacity only (ADR 0035); with Motion below Full nothing moves and every card is simply where it
// belongs.
//
// Flights, sweeps and turns run on shared values started from an effect (CHANGES 2026-12-03), not
// CSS keyframes. A CSS animation's clock starts when React hands it over, during the render; on a
// phone that render and its commit can take a few hundred ms (and Reanimated holds its frames
// while React commits), so a 400 ms flight was mostly over before its first frame and cards
// seemed to jump. A shared-value animation starts on the UI thread's next frame, so it is always
// seen whole. The view mounts at the start of its path (the shared value's first value).
import { useEffect, useMemo, type ReactNode } from 'react';
import { View, type StyleProp, type ViewStyle } from 'react-native';
import Animated, {
  Easing,
  useAnimatedStyle,
  useSharedValue,
  withDelay,
  withTiming,
} from 'react-native-reanimated';

import { CSS_EASE_IN_OUT, CSS_EASE_OUT, EASE_IN_OUT, useProgress } from '@/theme/motion';

export interface FlyFrom {
  /** Where the card starts, relative to where it lands (px). */
  x: number;
  y: number;
  /** Its turn (degrees) and size at the start. */
  rotate?: number;
  scale?: number;
}

/** The in-out curve as a function, for easing each part of a path separately in a worklet. */
const easeInOut = Easing.bezierFn(0.77, 0, 0.175, 1);

/**
 * Lands its children: they start at `from` and arrive where the style puts them. Keep any turn of
 * the card on an inner view: the animation owns this view's transform. Remount it (a new `key`)
 * for each new flight.
 */
export function Fly({
  from,
  run,
  duration,
  delay = 0,
  style,
  children,
}: {
  from: FlyFrom;
  run: boolean;
  duration: number;
  delay?: number;
  style?: StyleProp<ViewStyle>;
  children: ReactNode;
}) {
  const progress = useProgress(run, duration, delay);
  const { x, y } = from;
  const rotate = from.rotate ?? 0;
  const scale = from.scale ?? 0.75;
  const flight = useAnimatedStyle(() => {
    const k = progress.get();
    const rest = 1 - k;
    return {
      opacity: 0.6 + 0.4 * k,
      transform: [
        { translateX: x * rest },
        { translateY: y * rest },
        { rotate: `${rotate * rest}deg` },
        { scale: scale + (1 - scale) * k },
      ],
    };
  });
  return <Animated.View style={[style, flight]}>{children}</Animated.View>;
}

/** Holds its children for `delay`, then slides them `to` (px) and fades them out (a trick taken). */
export function Sweep({
  to,
  run,
  duration,
  delay,
  style,
  children,
}: {
  to: { x: number; y: number };
  run: boolean;
  duration: number;
  delay: number;
  style?: StyleProp<ViewStyle>;
  children: ReactNode;
}) {
  // Held at the start until it runs; once run it stays gone.
  const going = run && duration > 0;
  const progress = useSharedValue(0);
  useEffect(() => {
    if (!going) {
      progress.set(0);
      return;
    }
    progress.set(withDelay(delay, withTiming(1, { duration, easing: Easing.linear })));
  }, [going, duration, delay, progress]);
  const { x, y } = to;
  const sweep = useAnimatedStyle(() => {
    const k = progress.get();
    // Two legs, each eased: most of the way while shrinking, then the rest while fading.
    const first = easeInOut(Math.min(1, k / 0.75));
    const second = easeInOut(Math.max(0, (k - 0.75) / 0.25));
    const along = 0.85 * first + 0.15 * second;
    return {
      opacity: 1 - second,
      transform: [
        { translateX: x * along },
        { translateY: y * along },
        { scale: 1 - 0.38 * first - 0.12 * second },
      ],
    };
  });
  return <Animated.View style={[style, sweep]}>{children}</Animated.View>;
}

/** Turns a card over: `back` shows first and turns away, then the face (children) turns in. */
export function TurnOver({
  run,
  duration,
  delay = 0,
  back,
  children,
}: {
  run: boolean;
  duration: number;
  delay?: number;
  back: ReactNode;
  children: ReactNode;
}) {
  const going = run && duration > 0;
  const progress = useProgress(run, duration, delay, EASE_IN_OUT);
  const face = useAnimatedStyle(() => {
    const k = progress.get();
    return {
      opacity: k < 0.5 ? 0 : 1,
      transform: [{ perspective: 700 }, { rotateY: `${k < 0.5 ? -90 : (k - 1) * 180}deg` }],
    };
  });
  const backSide = useAnimatedStyle(() => {
    const k = progress.get();
    return {
      opacity: k < 0.5 ? 1 : 0,
      transform: [{ perspective: 700 }, { rotateY: `${Math.min(90, k * 180)}deg` }],
    };
  });
  if (!going) return <>{children}</>;
  return (
    <View>
      <Animated.View style={face}>{children}</Animated.View>
      <Animated.View
        pointerEvents="none"
        style={[{ position: 'absolute', left: 0, top: 0 }, backSide]}
      >
        {back}
      </Animated.View>
    </View>
  );
}

const GLOW = {
  from: { opacity: 0.35, transform: [{ scale: 0.98 }] },
  to: { opacity: 0.95, transform: [{ scale: 1.05 }] },
};

/**
 * A soft ring that breathes behind whoever plays now (still when Motion is not Full). It breathes
 * a few times and then holds (CHANGES 2026-12-03): breathing for ever redrew the whole table every
 * frame, which left no headroom for the cards' motion on mid-range phones.
 */
export function Glow({
  run,
  color,
  radius,
  style,
}: {
  run: boolean;
  color: string;
  radius: number;
  style?: StyleProp<ViewStyle>;
}) {
  return (
    <Animated.View
      pointerEvents="none"
      style={[
        {
          position: 'absolute',
          left: -5,
          right: -5,
          top: -5,
          bottom: -5,
          borderRadius: radius + 5,
          borderWidth: 3,
          borderColor: color,
          boxShadow: `0 0 12px 2px ${color}`,
          opacity: run ? undefined : 0.9,
        },
        style,
        run
          ? {
              animationName: GLOW,
              animationDuration: 900,
              animationIterationCount: 5,
              animationDirection: 'alternate',
              animationFillMode: 'forwards',
              animationTimingFunction: CSS_EASE_IN_OUT,
            }
          : null,
      ]}
    />
  );
}

const RISE = {
  '0%': { opacity: 0, transform: [{ translateY: 8 }, { scale: 0.9 }] },
  '15%': { opacity: 1, transform: [{ translateY: 0 }, { scale: 1 }] },
  '80%': { opacity: 1, transform: [{ translateY: -10 }, { scale: 1 }] },
  '100%': { opacity: 0, transform: [{ translateY: -18 }, { scale: 1 }] },
};

const SHOW_NOTE = {
  '0%': { opacity: 0, transform: [{ scale: 0.94 }] },
  '10%': { opacity: 1, transform: [{ scale: 1 }] },
  '88%': { opacity: 1, transform: [{ scale: 1 }] },
  '100%': { opacity: 0, transform: [{ scale: 0.98 }] },
};

/**
 * Something that shows for a moment and goes: a "+1" rising off a seat (`rise`), or a note in
 * the middle of the table. Without motion it simply shows; the board stops rendering it later.
 */
export function Flash({
  run,
  duration,
  delay = 0,
  rise = false,
  style,
  children,
}: {
  run: boolean;
  duration: number;
  delay?: number;
  rise?: boolean;
  style?: StyleProp<ViewStyle>;
  children: ReactNode;
}) {
  return (
    <Animated.View
      pointerEvents="none"
      style={[
        style,
        run
          ? {
              animationName: rise ? RISE : SHOW_NOTE,
              animationDuration: duration,
              animationDelay: delay,
              animationFillMode: 'both',
              animationTimingFunction: CSS_EASE_OUT,
            }
          : null,
      ]}
    >
      {children}
    </Animated.View>
  );
}

/** A deterministic 0–1 value per index (confetti positions stay put across renders). */
const jitter = (i: number, salt: number) => {
  const v = Math.sin(i * 12.9898 + salt * 78.233) * 43758.5453;
  return v - Math.floor(v);
};

/** Confetti over the table for a winner: pieces fall and spin once, then are gone. */
export function Confetti({
  width,
  height,
  colors,
  run,
}: {
  width: number;
  height: number;
  colors: readonly string[];
  run: boolean;
}) {
  const pieces = useMemo(
    () =>
      Array.from({ length: 42 }, (_, i) => {
        const drift = (jitter(i, 3) - 0.5) * width * 0.25;
        const spin = 360 + jitter(i, 4) * 540;
        return {
          left: jitter(i, 1) * width,
          size: 6 + jitter(i, 2) * 6,
          color: colors[i % colors.length]!,
          delay: jitter(i, 5) * 700,
          duration: 1700 + jitter(i, 6) * 1100,
          round: i % 3 === 0,
          keyframes: {
            '0%': {
              opacity: 1,
              transform: [{ translateY: -20 }, { translateX: 0 }, { rotate: '0deg' }],
            },
            '85%': { opacity: 1 },
            '100%': {
              opacity: 0,
              transform: [
                { translateY: height + 20 },
                { translateX: drift },
                { rotate: `${spin}deg` },
              ],
            },
          },
        };
      }),
    [width, height, colors],
  );
  if (!run) return null;
  return (
    <View
      pointerEvents="none"
      style={{ position: 'absolute', left: 0, top: 0, width, height, zIndex: 200 }}
    >
      {pieces.map((p, i) => (
        <Animated.View
          key={i}
          style={{
            position: 'absolute',
            left: p.left,
            top: 0,
            width: p.size,
            height: p.round ? p.size : p.size * 0.45,
            borderRadius: p.round ? p.size / 2 : 1,
            backgroundColor: p.color,
            animationName: p.keyframes,
            animationDuration: p.duration,
            animationDelay: p.delay,
            animationFillMode: 'both',
            animationTimingFunction: CSS_EASE_OUT,
          }}
        />
      ))}
    </View>
  );
}
