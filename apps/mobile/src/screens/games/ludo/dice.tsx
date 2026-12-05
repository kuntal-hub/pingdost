// The die (ADR 0050): a shaded cube in the roller's color that tumbles for the whole roll (two
// turns with small hops), then settles. It is the roll button on the user's turn. While it
// tumbles it shows no pips: the number appears only once it lands, so no passing face reads as
// the result.
import { type ReactNode } from 'react';
import { View, type ViewStyle } from 'react-native';
import Animated, { Easing, useAnimatedStyle } from 'react-native-reanimated';

import { Tap } from '@/components/tap';
import { CSS_EASE_IN_OUT, useProgress } from '@/theme/motion';
import type { GamePlayerLook } from '@pingdost/ui-tokens';

// Pip positions on a 3×3 grid (column, row) for each face.
const PIPS: Record<number, readonly (readonly [number, number])[]> = {
  1: [[1, 1]],
  2: [
    [0, 0],
    [2, 2],
  ],
  3: [
    [0, 0],
    [1, 1],
    [2, 2],
  ],
  4: [
    [0, 0],
    [2, 0],
    [0, 2],
    [2, 2],
  ],
  5: [
    [0, 0],
    [2, 0],
    [1, 1],
    [0, 2],
    [2, 2],
  ],
  6: [
    [0, 0],
    [2, 0],
    [0, 1],
    [2, 1],
    [0, 2],
    [2, 2],
  ],
};

// The hops stay small and the highest ones fall on square angles, so the spinning die never
// leaves its slot in the player panel (`DIE_SLOT` in panels.tsx: at most 13 px past its edge,
// where the panel's border starts). Keep in step with `pd-tumble` in the web app's styles.css.
// Each leg eases out on its own, as CSS keyframes do (`pd-tumble`).
const TUMBLE_AT = [0, 0.18, 0.4, 0.58, 0.76, 0.9, 1];
const TUMBLE_Y = [0, -4, 0, -3, 0, -1, 0];
const TUMBLE_TURN = [0, 180, 330, 450, 560, 690, 720];
const TUMBLE_SCALE = [1, 1.04, 0.96, 1.02, 0.98, 1, 1];
const SETTLE_AT = [0, 0.55, 1];
const SETTLE_SCALE = [1.18, 0.94, 1];
const easeOut = Easing.bezierFn(0.23, 1, 0.32, 1);
const pop = Easing.bezierFn(0.34, 1.56, 0.64, 1);

/** The value at `t` (0–1) of keyframes `values` at `at`, each leg eased by `ease`. */
function keyframes(at: number[], values: number[], t: number, ease: (x: number) => number) {
  'worklet';
  let i = 0;
  while (i < at.length - 2 && t > at[i + 1]!) i++;
  const f = ease(Math.min(1, Math.max(0, (t - at[i]!) / (at[i + 1]! - at[i]!))));
  return values[i]! + (values[i + 1]! - values[i]!) * f;
}

const BECKON = {
  '0%': { transform: [{ scale: 1 }, { rotate: '0deg' }] },
  '30%': { transform: [{ scale: 1.08 }, { rotate: '-6deg' }] },
  '60%': { transform: [{ scale: 1.08 }, { rotate: '6deg' }] },
  '100%': { transform: [{ scale: 1 }, { rotate: '0deg' }] },
};

type DieMotion = 'tumble' | 'settle' | 'beckon' | 'still';

/**
 * The cube. The tumble and the landing run on a UI-thread clock that starts as the die mounts
 * (CHANGES 2026-12-03): as CSS keyframes they began a few frames late and ended before the
 * number showed. The beckon is a loop, so CSS is fine for it.
 */
function DieBody({
  mode,
  duration,
  style,
  children,
}: {
  mode: DieMotion;
  duration: number;
  style: ViewStyle;
  children: ReactNode;
}) {
  const tumble = useProgress(mode === 'tumble', duration, 0, Easing.linear);
  const settle = useProgress(mode === 'settle', 300, 0, Easing.linear);
  const motion = useAnimatedStyle(() => {
    if (mode === 'tumble') {
      const t = tumble.get();
      return {
        transform: [
          { translateY: keyframes(TUMBLE_AT, TUMBLE_Y, t, easeOut) },
          { rotate: `${keyframes(TUMBLE_AT, TUMBLE_TURN, t, easeOut)}deg` },
          { scale: keyframes(TUMBLE_AT, TUMBLE_SCALE, t, easeOut) },
        ],
      };
    }
    if (mode === 'settle') {
      return { transform: [{ scale: keyframes(SETTLE_AT, SETTLE_SCALE, settle.get(), pop) }] };
    }
    return {};
  });
  const beckon =
    mode === 'beckon'
      ? {
          animationName: BECKON,
          animationDuration: 1200,
          animationIterationCount: 'infinite' as const,
          animationTimingFunction: CSS_EASE_IN_OUT,
        }
      : null;
  return <Animated.View style={[style, beckon, motion]}>{children}</Animated.View>;
}

interface DiceProps {
  value: number | null;
  rolling: boolean;
  /** Changes with every roll, so the same face twice still settles. */
  rollId: number;
  look: GamePlayerLook;
  /** The user may roll now. */
  ready: boolean;
  onRoll: () => void;
  size: number;
  moves: boolean;
  /** How long a roll tumbles (the controller's pace). */
  duration: number;
  /** Dimmed: another player's last roll. */
  idle?: boolean;
  /**
   * `value` is the game's latest roll. Only then does the die land with a bounce: a turn that
   * passes to a player shows their old number still, so the die moves only when they roll.
   */
  fresh?: boolean;
}

export function Dice({
  value,
  rolling,
  rollId,
  look,
  ready,
  onRoll,
  size,
  moves,
  duration,
  idle = false,
  fresh = true,
}: DiceProps) {
  // No pips while rolling: the result shows only when the die has landed.
  const pips: readonly (readonly [number, number])[] = rolling ? [] : PIPS[value ?? 6]!;
  const pip = size * 0.17;
  const mode: DieMotion = !moves
    ? 'still'
    : rolling
      ? 'tumble'
      : ready
        ? 'beckon'
        : value !== null && !idle && fresh
          ? 'settle'
          : 'still';

  return (
    <Tap
      accessibilityLabel={
        ready
          ? 'Roll the dice'
          : rolling
            ? 'Rolling the dice'
            : value
              ? `The dice shows ${value}`
              : 'Dice'
      }
      accessibilityState={{ disabled: !ready, busy: rolling }}
      disabled={!ready}
      feedback="light"
      scaleTo={0.9}
      onPress={onRoll}
      hitSlop={Math.max(0, (48 - size) / 2)}
    >
      <DieBody
        key={rolling ? `rolling${rollId}` : `face${rollId}${ready ? 'r' : ''}`}
        mode={mode}
        duration={duration}
        style={{
          width: size,
          height: size,
          borderRadius: size * 0.22,
          backgroundImage: `linear-gradient(145deg, ${look.light}, ${look.fill} 52%, ${look.dark})`,
          borderWidth: Math.max(1.5, size * 0.04),
          borderColor: look.ring,
          boxShadow: `0 ${size * 0.08}px ${size * 0.14}px rgba(0, 0, 0, 0.35), inset 0 ${-size * 0.06}px 0 ${look.dark}`,
          padding: size * 0.15,
          // Without motion a roll is a dimmed blank die until the number shows.
          opacity: idle ? 0.55 : rolling && !moves ? 0.6 : 1,
        }}
      >
        <View style={{ flex: 1 }}>
          {pips.map(([column, row], i) => (
            <View
              key={i}
              style={{
                position: 'absolute',
                width: pip,
                height: pip,
                borderRadius: pip / 2,
                backgroundColor: look.on,
                boxShadow: `inset 0 ${pip * 0.15}px ${pip * 0.2}px rgba(0, 0, 0, 0.35)`,
                left: `${column * 50}%`,
                top: `${row * 50}%`,
                transform: [{ translateX: -pip * (column / 2) }, { translateY: -pip * (row / 2) }],
              }}
            />
          ))}
        </View>
      </DieBody>
    </Tap>
  );
}
