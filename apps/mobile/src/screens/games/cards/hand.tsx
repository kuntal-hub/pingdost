// The user's hand on the phone (CHANGES 2026-11-22): the cards fanned along the bottom of the
// table, turning a little from the middle out. Cards that can be played stand up; dealt cards fly
// in from the dealer.
//
// Playing (CHANGES 2026-12-03, like the web): tap a card that stands up and it flies to where it
// lands (the pile, your place in the trick) while the rest of the hand closes the gap. Dragging it
// up and letting go does the same. A card that can't be played shakes. The flight runs on the UI
// thread from the touch, and the game hears of the move only when the card has landed: the
// board's render and save then happen while nothing moves, and the board shows the card where the
// hand left it. One pan for the whole hand (one detector per card costs a lot in dev builds, ADR
// 0047): it finds the card under the finger from the fan's layout. Screen readers play a card with
// the usual double tap.
//
// Every card's place is a shared value moved by an effect (not a CSS transition, whose clock
// starts during React's render and was often over before the first frame showed it).
import {
  memo,
  useEffect,
  useImperativeHandle,
  useLayoutEffect,
  useRef,
  useState,
  type ReactNode,
  type Ref,
} from 'react';
import { View } from 'react-native';
import { GestureDetector, usePanGesture } from 'react-native-gesture-handler';
import Animated, {
  Easing,
  useAnimatedStyle,
  useSharedValue,
  withDelay,
  withSequence,
  withSpring,
  withTiming,
  type SharedValue,
} from 'react-native-reanimated';
import { scheduleOnRN, scheduleOnUI } from 'react-native-worklets';

import { EASE_OUT, haptic } from '@/theme/motion';
import { fanLayout } from '@pingdost/games';

import type { FlyFrom } from './motion';

/** Where a played card left the hand (its centre in the table, and its turn). */
export interface HandOrigin {
  x: number;
  y: number;
  rotate: number;
  /** It already flew to where it lands (the board shows it there without a flight of its own). */
  landed?: boolean;
}

/** Where a played card lands: its centre in the table, its turn, its size against the hand's. */
export interface HandTarget {
  x: number;
  y: number;
  rotate: number;
  scale: number;
}

export interface HandItem {
  id: string | number;
  label: string;
  /** It can be played now (it stands up). */
  ok: boolean;
  /** It can't be played (not playable, or not the user's turn). */
  disabled: boolean;
  /** Play it; `from` is where it left the hand. With a `target`, this runs once it has landed. */
  onPress: (from: HandOrigin) => void;
  /** Where it lands when played. Without one the move is made at once and the board flies it. */
  target?: HandTarget | null;
  /**
   * Something is asked first (a wild's color): a tap runs `onPress` at once, and the board throws
   * the card with `HandFanHandle.throwCard` once it has the answer.
   */
  ask?: boolean;
  /** The card itself. */
  face: ReactNode;
  /** It is arriving now: from where (relative to its place) and after how long. */
  enter?: { from: FlyFrom; delay: number } | null;
}

export interface HandFanHandle {
  /** Flies a card to its target, then runs `then` (an `ask` card once answered). */
  throwCard(id: string | number, then: () => void): void;
}

/** A played card's flight, and the rest of the hand closing up. */
const THROW_MS = 380;
const CLOSE_MS = 300;
/** Softer than the usual ease-out (which covers most of the way in 100 ms): the flight is seen. */
const THROW_EASE = Easing.bezier(0.25, 0.8, 0.35, 1);
/** A card settling into a new place in the hand. */
const SETTLE_MS = 240;
const BACK = { duration: 300, dampingRatio: 0.8 } as const;

type Id = string | number;
interface Pose {
  x: number;
  y: number;
  r: number;
}

/** What every card reads on the UI thread: who is held, thrown, leaving, and how far along. */
interface HandMotion {
  held: SharedValue<Id | null>;
  dragX: SharedValue<number>;
  dragY: SharedValue<number>;
  shaken: SharedValue<Id | null>;
  shake: SharedValue<number>;
  thrown: SharedValue<Id | null>;
  throwP: SharedValue<number>;
  /** Where the thrown card started (its place plus any drag): x, y, turn, lift, size. */
  start: SharedValue<{ x: number; y: number; r: number; l: number; s: number }>;
  /** The index of the card leaving (the others close up), and how far they have. */
  leaving: SharedValue<number>;
  closeP: SharedValue<number>;
}

const HandCard = memo(function HandCard({
  id,
  index,
  rest,
  lift,
  stay,
  down,
  target,
  enter,
  snap,
  moves,
  duration,
  motion,
  label,
  ok,
  disabled,
  onActivate,
  children,
}: {
  id: Id;
  index: number;
  /** Its place in the fan (top-left in the hand's box) and turn. */
  rest: Pose;
  lift: number;
  /** Its place if a card after it leaves (`stay`) or one before it (`down`). */
  stay: Pose | null;
  down: Pose | null;
  /** Where it lands when played (top-left in the hand's box), turn and size. */
  target: { x: number; y: number; r: number; s: number } | null;
  enter: { from: FlyFrom; delay: number } | null;
  /** Its new place was already reached on the UI thread (the hand closed up): no motion. */
  snap: boolean;
  moves: boolean;
  duration: number;
  motion: HandMotion;
  label: string;
  ok: boolean;
  disabled: boolean;
  onActivate: (id: Id) => void;
  children: ReactNode;
}) {
  const arriving = moves && enter !== null;
  const x = useSharedValue(arriving ? rest.x + enter.from.x : rest.x);
  const y = useSharedValue(arriving ? rest.y + enter.from.y : rest.y);
  const r = useSharedValue(arriving ? rest.r + (enter.from.rotate ?? 0) : rest.r);
  const l = useSharedValue(arriving ? 0 : lift);
  const s = useSharedValue(arriving ? (enter.from.scale ?? 0.75) : 1);
  const o = useSharedValue(arriving ? 0.6 : 1);
  const mounted = useRef(false);

  useLayoutEffect(() => {
    const timing = { duration: SETTLE_MS, easing: EASE_OUT };
    if (!mounted.current) {
      mounted.current = true;
      if (!arriving) return;
      const fly = { duration, easing: EASE_OUT };
      const delay = enter.delay;
      x.set(withDelay(delay, withTiming(rest.x, fly)));
      y.set(withDelay(delay, withTiming(rest.y, fly)));
      r.set(withDelay(delay, withTiming(rest.r, fly)));
      s.set(withDelay(delay, withTiming(1, fly)));
      o.set(withDelay(delay, withTiming(1, fly)));
      l.set(withDelay(delay + duration, withTiming(lift, timing)));
      return;
    }
    if (snap || !moves) {
      x.set(rest.x);
      y.set(rest.y);
      r.set(rest.r);
      // The close-up put every card down; one that stands up again rises.
      l.set(snap ? 0 : lift);
      if (snap && lift > 0 && moves) l.set(withTiming(lift, timing));
      s.set(1);
      o.set(1);
      return;
    }
    x.set(withTiming(rest.x, timing));
    y.set(withTiming(rest.y, timing));
    r.set(withTiming(rest.r, timing));
    l.set(withTiming(lift, timing));
    // `enter` and `duration` count only when the card first mounts.
  }, [rest.x, rest.y, rest.r, lift, snap, moves]);

  const { held, dragX, dragY, shaken, shake, thrown, throwP, start, leaving, closeP } = motion;
  const style = useAnimatedStyle(() => {
    let X = x.get();
    let Y = y.get();
    let R = r.get();
    let L = l.get();
    let S = s.get();
    let Z = 0;
    if (thrown.get() === id && target) {
      const k = throwP.get();
      const from = start.get();
      X = from.x + (target.x - from.x) * k;
      Y = from.y + (target.y - from.y) * k;
      R = from.r + (target.r - from.r) * k;
      L = from.l * (1 - k);
      // Lifted a little on the way (it grows, then settles to its size there).
      S = (from.s + (target.s - from.s) * k) * (1 + 0.08 * Math.sin(Math.PI * k));
      Z = 100;
    } else {
      const gone = leaving.get();
      const after = gone < 0 || gone === index ? null : index < gone ? stay : down;
      if (after) {
        const k = closeP.get();
        X += (after.x - X) * k;
        Y += (after.y - Y) * k;
        R += (after.r - R) * k;
        L -= L * k;
      }
      if (held.get() === id) {
        const dy = dragY.get();
        X += dragX.get();
        Y += dy;
        S *= 1 + Math.min(0.1, Math.max(0, -dy) / 500);
        Z = 50;
      }
      if (shaken.get() === id) X += shake.get();
    }
    return {
      zIndex: Z,
      opacity: o.get(),
      transform: [
        { translateX: X },
        { translateY: Y },
        { rotate: `${R}deg` },
        { translateY: -L },
        { scale: S },
      ],
    };
  });

  return (
    <Animated.View style={[{ position: 'absolute', left: 0, top: 0 }, style]}>
      <View
        accessible
        accessibilityRole="button"
        accessibilityLabel={label}
        accessibilityHint={ok ? 'Plays it' : undefined}
        accessibilityState={{ disabled }}
        accessibilityActions={disabled ? [] : [{ name: 'activate' }]}
        onAccessibilityAction={(event) => {
          if (event.nativeEvent.actionName === 'activate') onActivate(id);
        }}
      >
        {children}
      </View>
    </Animated.View>
  );
});

export function HandFan({
  items,
  left,
  top,
  width,
  cardWidth,
  cardHeight,
  moves,
  duration,
  after,
  ref,
}: {
  items: readonly HandItem[];
  /** The fan's box in the table. */
  left: number;
  top: number;
  width: number;
  cardWidth: number;
  cardHeight: number;
  moves: boolean;
  /** Kept for the boards' call sites; the cards are drawn by `items`. */
  dark?: boolean;
  /** One card's flight when dealt. */
  duration: number;
  /** The fan's box with one card fewer (when it is centred on the table it moves). */
  after?: { left: number; width: number };
  ref?: Ref<HandFanHandle>;
}) {
  const n = items.length;
  const fan = fanLayout(n, width, cardWidth);
  const lift = cardWidth * 0.24;
  // Room above the cards for the lift and the start of a drag.
  const pad = lift + 10;
  const next = after ?? { left, width };
  const fanAfter = fanLayout(Math.max(0, n - 1), next.width, cardWidth);
  const shift = next.left - left;
  const restOf = (i: number): Pose => ({
    x: fan[i]!.left,
    y: fan[i]!.top + pad,
    r: fan[i]!.rotate,
  });
  const afterOf = (i: number): Pose | null =>
    i >= 0 && i < fanAfter.length
      ? { x: fanAfter[i]!.left + shift, y: fanAfter[i]!.top + pad, r: fanAfter[i]!.rotate }
      : null;
  const targetOf = (item: HandItem) =>
    item.target
      ? {
          x: item.target.x - left - cardWidth / 2,
          y: item.target.y - (top - pad) - cardHeight / 2,
          r: item.target.rotate,
          s: item.target.scale,
        }
      : null;

  const motion: HandMotion = {
    held: useSharedValue<Id | null>(null),
    dragX: useSharedValue(0),
    dragY: useSharedValue(0),
    shaken: useSharedValue<Id | null>(null),
    shake: useSharedValue(0),
    thrown: useSharedValue<Id | null>(null),
    throwP: useSharedValue(0),
    start: useSharedValue({ x: 0, y: 0, r: 0, l: 0, s: 1 }),
    leaving: useSharedValue(-1),
    closeP: useSharedValue(0),
  };
  const { held, dragX, dragY, shaken, shake, thrown, throwP, start, leaving, closeP } = motion;
  const moved = useSharedValue(false);
  const busy = useSharedValue(false);

  // The card that landed and whose move was sent; the render without it snaps the rest in place.
  const [landedId, setLandedId] = useState<Id | null>(null);
  const snap = landedId !== null && !items.some((item) => item.id === landedId);
  const latest = useRef(items);
  const then = useRef<{ id: Id; run: () => void } | null>(null);
  useLayoutEffect(() => {
    latest.current = items;
  });
  useLayoutEffect(() => {
    if (!snap) return;
    // The hand is now drawn as it closed up (each card's new place is where the close-up took
    // it): back to rest, ready for the next card. The same card may come back to the hand later.
    leaving.set(-1);
    closeP.set(0);
    thrown.set(null);
    throwP.set(0);
    busy.set(false);
    setLandedId(null);
  }, [snap, leaving, closeP, thrown, throwP, busy]);

  // A card that landed but stayed in the hand (the move wasn't taken: the turn ran out, say)
  // flies back after a moment.
  useEffect(() => {
    if (landedId === null || snap) return;
    const timer = setTimeout(() => {
      scheduleOnUI(() => {
        'worklet';
        throwP.set(withTiming(0, { duration: THROW_MS, easing: EASE_OUT }));
        closeP.set(
          withTiming(0, { duration: CLOSE_MS, easing: EASE_OUT }, () => {
            leaving.set(-1);
            thrown.set(null);
            busy.set(false);
          }),
        );
      });
      setLandedId(null);
    }, 1500);
    return () => clearTimeout(timer);
  }, [landedId, snap, throwP, closeP, leaving, thrown, busy]);

  // The fan's layout as plain numbers for the gesture (it runs on the UI thread).
  const ids = items.map((item) => item.id);
  const lefts = fan.map((spot) => spot.left);
  const tops = fan.map((spot, i) => spot.top + pad - (items[i]!.ok ? lift : 0));
  const rests = items.map((_, i) => restOf(i));
  const lifts = items.map((item) => (item.ok ? lift : 0));
  const playable = items.map((item) => item.ok && !item.disabled);
  const asks = items.map((item) => !!item.ask);
  const flies = items.map((item) => moves && !!item.target);
  const threshold = cardHeight * 0.32;

  const originOf = (item: HandItem, index: number, dx: number, dy: number): HandOrigin => {
    if (item.target && moves) return { ...item.target, landed: true };
    const spot = fan[index]!;
    return {
      x: left + spot.left + cardWidth / 2 + dx,
      y: top + spot.top - lift + cardHeight / 2 + dy,
      rotate: spot.rotate,
    };
  };
  /** The card is where it lands (or there is no flight): make the move. */
  const play = (id: Id, dx: number, dy: number) => {
    const index = latest.current.findIndex((item) => item.id === id);
    const item = latest.current[index];
    const pending = then.current?.id === id ? then.current.run : null;
    then.current = null;
    if (!item) return;
    if (item.target && moves) setLandedId(id);
    if (pending) pending();
    else if (!item.disabled) item.onPress(originOf(item, index, dx, dy));
  };
  const tapped = (id: Id) => {
    const item = latest.current.find((entry) => entry.id === id);
    if (!item) return;
    if (item.ask && !item.disabled) {
      haptic('light');
      item.onPress(originOf(item, latest.current.indexOf(item), 0, 0));
    } else haptic('selection');
  };

  /** Starts a card's flight (UI thread): from its place plus any drag, to its target. */
  const throwAt = (i: number) => {
    'worklet';
    const id = ids[i]!;
    if (busy.get()) return;
    if (!flies[i]) {
      scheduleOnRN(play, id, dragX.get(), dragY.get());
      return;
    }
    busy.set(true);
    const rest = rests[i]!;
    const dy = dragY.get();
    start.set({
      x: rest.x + dragX.get(),
      y: rest.y + dy,
      r: rest.r,
      l: lifts[i]!,
      s: 1 + Math.min(0.1, Math.max(0, -dy) / 500),
    });
    held.set(null);
    dragX.set(0);
    dragY.set(0);
    thrown.set(id);
    throwP.set(0);
    leaving.set(i);
    closeP.set(0);
    throwP.set(
      withTiming(1, { duration: THROW_MS, easing: THROW_EASE }, (done) => {
        if (done) scheduleOnRN(play, id, 0, 0);
      }),
    );
    closeP.set(withTiming(1, { duration: CLOSE_MS, easing: THROW_EASE }));
  };

  useImperativeHandle(ref, () => ({
    throwCard: (id, run) => {
      const i = items.findIndex((item) => item.id === id);
      if (i < 0) return;
      then.current = { id, run };
      haptic('light');
      scheduleOnUI(throwAt, i);
    },
  }));

  const activate = (id: Id) => {
    const i = latest.current.findIndex((item) => item.id === id);
    const item = latest.current[i];
    if (!item || item.disabled) return;
    if (item.ask) {
      tapped(id);
      return;
    }
    haptic('light');
    scheduleOnUI(throwAt, i);
  };

  const pan = usePanGesture({
    minDistance: 8,
    onBegin: (event) => {
      'worklet';
      let found = -1;
      if (!busy.get()) {
        for (let i = lefts.length - 1; i >= 0; i--) {
          const x = lefts[i]!;
          const y = tops[i]!;
          if (
            event.x >= x &&
            event.x <= x + cardWidth &&
            event.y >= y &&
            event.y <= y + cardHeight
          ) {
            found = i;
            break;
          }
        }
      }
      moved.set(false);
      dragX.set(0);
      dragY.set(0);
      held.set(found >= 0 ? ids[found]! : null);
    },
    onActivate: () => {
      'worklet';
      moved.set(true);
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
      if (id === null) return;
      const i = ids.indexOf(id);
      if (!(playable[i] ?? false)) return;
      const far = event.translationY < -threshold;
      const flick = event.velocityY < -650 && event.translationY < -16;
      if (!far && !flick) return;
      // A card that asks first (a wild's color) goes back to the hand while the board asks.
      if (asks[i]) scheduleOnRN(tapped, id);
      else {
        scheduleOnRN(haptic, 'light');
        throwAt(i);
      }
    },
    onFinalize: () => {
      'worklet';
      const id = held.get();
      if (id === null) return;
      const i = ids.indexOf(id);
      if (!moved.get()) {
        // A tap: a playable card is played; one that asks first asks; any other card shakes.
        held.set(null);
        if (playable[i] && !asks[i]) {
          scheduleOnRN(haptic, 'light');
          throwAt(i);
        } else {
          if (!playable[i]) {
            shaken.set(id);
            shake.set(
              withSequence(
                withTiming(-5, { duration: 50 }),
                withTiming(5, { duration: 70 }),
                withTiming(0, { duration: 50 }),
              ),
            );
          }
          scheduleOnRN(tapped, id);
        }
        return;
      }
      // Not played: it springs back into the hand (still held, so it stays on top on the way).
      if (!moves) {
        held.set(null);
        dragX.set(0);
        dragY.set(0);
        return;
      }
      dragX.set(withSpring(0, BACK));
      dragY.set(
        withSpring(0, BACK, (done) => {
          if (done && held.get() === id) held.set(null);
        }),
      );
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
        {items.map((item, i) => (
          <HandCard
            key={item.id}
            id={item.id}
            index={i}
            rest={rests[i]!}
            lift={lifts[i]!}
            stay={afterOf(i)}
            down={afterOf(i - 1)}
            target={targetOf(item)}
            enter={item.enter ?? null}
            snap={snap}
            moves={moves}
            duration={duration}
            motion={motion}
            label={item.label}
            ok={item.ok}
            disabled={item.disabled}
            onActivate={activate}
          >
            {item.face}
          </HandCard>
        ))}
      </Animated.View>
    </GestureDetector>
  );
}
