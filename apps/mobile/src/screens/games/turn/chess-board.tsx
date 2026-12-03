// Chess on the phone (Phase 44; the 3D set and its motion, CHANGES 2026-12-02): a wooden board
// turned so the user's side is at the bottom, with turned pieces that cast shadows.
//
// Playing: touch one of your pieces and it lifts and shows its moves (dots, and rings round pieces
// it can take); touch a square to move there, or drag the piece. The drag runs on the UI thread
// (one pan for the whole board, like the card hand), the square under the finger is outlined, and
// a piece dropped where it can't go springs home. A promotion asks at the square, with a column of
// pieces to choose from.
//
// Motion (Full only; otherwise pieces are simply where they belong): a moved piece bounces across
// like a Ludo piece, one hop per square (a knight jumps once, high; CHANGES 2026-12-03), a taken
// piece topples as the mover comes down on it, castling moves the rook too, a pawn becomes its new
// piece as it lands, a king in check glows, and a mated or resigning king falls over. Wooden
// sounds as pieces land. Each moving piece has three layers: its path across the board, its
// shadow, and the piece's bounce, all driven by one UI-thread clock.
import { memo, useEffect, useMemo, useRef, useState } from 'react';
import { AccessibilityInfo, View } from 'react-native';
import { GestureDetector, usePanGesture } from 'react-native-gesture-handler';
import Animated, {
  Easing,
  useAnimatedStyle,
  useSharedValue,
  withSpring,
  withTiming,
} from 'react-native-reanimated';
import Svg, { Circle, Defs, RadialGradient, Stop } from 'react-native-svg';
import { scheduleOnRN } from 'react-native-worklets';

import { Tap } from '@/components/tap';
import { playGameSound } from '@/games/sounds';
import { CSS_EASE_IN_OUT, CSS_EASE_OUT, EASE_OUT, haptic, useProgress } from '@/theme/motion';
import {
  BISHOP,
  CHESS_BOARD,
  chessBurstAt,
  chessMotion,
  chessPosition,
  chessSideOf,
  chessTakeAt,
  KING,
  KNIGHT,
  PAWN,
  PIECE_NAMES,
  QUEEN,
  ROOK,
  squareName,
  type ChessGlide,
  type ChessMove,
  type ChessState,
} from '@pingdost/games';
import { gameBoardColors, type ChessColors } from '@pingdost/ui-tokens';

import { POP_IN, type TurnBoardProps } from './board-props';
import { BoardSurface, PieceArt, pieceFit, ShadowArt, ShadowLayer } from './chess-art';

type Ply = { from: number; to: number; promotion?: number };
const PROMOTIONS = [QUEEN, ROOK, BISHOP, KNIGHT];
/** A dropped piece going home: a reposition after a drag (no bounce). */
const HOME = { duration: 320, dampingRatio: 0.8 };

function useScreenReader(): boolean {
  const [on, setOn] = useState(false);
  useEffect(() => {
    void AccessibilityInfo.isScreenReaderEnabled().then(setOn);
    const subscription = AccessibilityInfo.addEventListener('screenReaderChanged', setOn);
    return () => subscription.remove();
  }, []);
  return on;
}

// ---- Motion -----------------------------------------------------------------------------------
//
// Moving pieces run on UI-thread clocks that start as they mount (`useProgress`), not CSS
// keyframes: a CSS animation's clock starts during React's render, and on a phone that render
// could use up most of a move before its first frame (CHANGES 2026-12-03).

/** How high a piece bounces, and a knight jumps (shares of a square). */
const BOUNCE = 0.3;
const JUMP = 0.55;
/** A landing squashes the piece for this share of a hop. */
const SQUASH = 0.35;

/** Where a bouncing piece is in its hops: how far up (0–1) and how squashed by a landing (0–1). */
function hopAt(t: number, hops: number): { air: number; squash: number } {
  'worklet';
  if (t >= 1) {
    const since = (t - 1) * hops;
    return { air: 0, squash: since < SQUASH ? Math.sin((Math.PI * since) / SQUASH) : 0 };
  }
  const k = Math.max(0, t) * hops;
  const frac = k - Math.floor(k);
  return {
    air: 4 * frac * (1 - frac),
    // Landing on a square on the way: a smaller squash as it pushes off again.
    squash: k >= 1 && frac < SQUASH ? 0.5 * Math.sin((Math.PI * frac) / SQUASH) : 0,
  };
}

const PULSE = {
  from: { opacity: 0.4, transform: [{ scale: 0.85 }] },
  to: { opacity: 1, transform: [{ scale: 1 }] },
};

/**
 * A piece on its way: it bounces from its old square to this one like a Ludo piece, one hop per
 * square (a knight jumps once, high), its shadow shrinking while it is up and the piece squashing
 * a little as it lands. A pawn that promotes turns into its new piece as it lands.
 */
const FlyingPiece = memo(function FlyingPiece({
  glide,
  dx,
  dy,
  cell,
  left,
  top,
  promotion,
  placed,
  colors,
}: {
  glide: ChessGlide;
  /** Where it starts, relative to where it lands (px). */
  dx: number;
  dy: number;
  cell: number;
  left: number;
  top: number;
  /** It lands as this piece. */
  promotion: number | null;
  /** Dropped here by a drag: it only settles, from where the finger let go. */
  placed: { dx: number; dy: number } | null;
  colors: ChessColors;
}) {
  const fit = pieceFit(cell);
  const box = {
    position: 'absolute',
    left: fit.left,
    top: fit.top,
    width: fit.size,
    height: fit.size,
  } as const;
  const hops = Math.max(1, glide.hops);
  const knight = glide.hop;
  // 0 → 1 across the board (linear, so each hop covers one square), then on while it lands.
  const end = 1 + SQUASH / hops;
  const travel = useProgress(placed === null, glide.ms * end, glide.delay, Easing.linear, end);
  const settle = useProgress(placed !== null, 170, 0, EASE_OUT);
  // A promotion: the pawn fades as it lands and the new piece pops in (1 → 1.25).
  const turn = useProgress(promotion !== null, glide.ms * 1.25, glide.delay, Easing.linear, 1.25);

  const height = cell * (knight ? JUMP : BOUNCE);
  const grow = knight ? 0.14 : 0.06;
  const drop = placed;
  const path = useAnimatedStyle(() => {
    if (drop) return { transform: [{ translateX: 0 }, { translateY: 0 }] };
    const p = Math.min(1, travel.get());
    return { transform: [{ translateX: dx * (1 - p) }, { translateY: dy * (1 - p) }] };
  });
  const shade = useAnimatedStyle(() => {
    const { air } = drop ? { air: 0 } : hopAt(travel.get(), hops);
    return {
      opacity: 1 - (knight ? 0.65 : 0.4) * air,
      transform: [{ scale: 1 - (knight ? 0.3 : 0.15) * air }],
    };
  });
  const body = useAnimatedStyle(() => {
    if (drop) {
      const k = settle.get();
      return {
        transform: [
          { translateX: drop.dx * (1 - k) },
          { translateY: (drop.dy - cell * 0.7) * (1 - k) },
          { scaleX: 1.25 - 0.25 * k },
          { scaleY: 1.25 - 0.25 * k },
        ],
      };
    }
    const { air, squash } = hopAt(travel.get(), hops);
    return {
      transform: [
        { translateX: 0 },
        { translateY: -height * air },
        { scaleX: 1 + grow * air + 0.06 * squash },
        { scaleY: 1 + grow * air - 0.1 * squash },
      ],
    };
  });
  const pawnOut = useAnimatedStyle(() => {
    const t = turn.get();
    return { opacity: t < 1 ? 1 : Math.max(0, 1 - (t - 1) / 0.25) };
  });
  const pieceIn = useAnimatedStyle(() => {
    const t = turn.get();
    if (t < 1) return { opacity: 0, transform: [{ scale: 0.8 }] };
    if (t < 1.15) {
      const k = (t - 1) / 0.15;
      return { opacity: k, transform: [{ scale: 0.8 + 0.32 * k }] };
    }
    return { opacity: 1, transform: [{ scale: 1.12 - 0.12 * Math.min(1, (t - 1.15) / 0.1) }] };
  });

  const art =
    promotion === null ? (
      <PieceArt piece={glide.piece} size={fit.size} colors={colors} />
    ) : (
      <>
        <Animated.View style={[{ position: 'absolute' }, pawnOut]}>
          <PieceArt piece={glide.piece} size={fit.size} colors={colors} />
        </Animated.View>
        <Animated.View style={pieceIn}>
          <PieceArt piece={promotion} size={fit.size} colors={colors} />
        </Animated.View>
      </>
    );
  return (
    <Animated.View
      pointerEvents="none"
      style={[{ position: 'absolute', left, top, width: cell, height: cell }, path]}
    >
      <Animated.View style={[box, shade]}>
        <ShadowArt size={fit.size} colors={colors} />
      </Animated.View>
      <Animated.View style={[box, { transformOrigin: '50% 90%' }, body]}>{art}</Animated.View>
    </Animated.View>
  );
});

/** A piece that stands still: lifted while picked, fallen over at the end of a lost game. */
const StillPiece = memo(function StillPiece({
  piece,
  left,
  top,
  cell,
  lifted,
  fall,
  fallDelay,
  moves,
  colors,
}: {
  piece: number;
  left: number;
  top: number;
  cell: number;
  lifted: boolean;
  /** Fallen to the right (1) or the left (−1). */
  fall: 0 | 1 | -1;
  /** Animate the fall after this long (null: it already lies there). */
  fallDelay: number | null;
  moves: boolean;
  colors: ChessColors;
}) {
  const fit = pieceFit(cell);
  const falling = useMemo(
    () =>
      fall === 0
        ? null
        : {
            '0%': { transform: [{ rotate: '0deg' }] },
            '55%': { transform: [{ rotate: `${fall * 92}deg` }] },
            '72%': { transform: [{ rotate: `${fall * 80}deg` }] },
            '86%': { transform: [{ rotate: `${fall * 87}deg` }] },
            '100%': { transform: [{ rotate: `${fall * 84}deg` }] },
          },
    [fall],
  );
  return (
    <View
      pointerEvents="none"
      style={{ position: 'absolute', left, top, width: cell, height: cell }}
    >
      <Animated.View
        style={[
          {
            position: 'absolute',
            left: fit.left,
            top: fit.top,
            width: fit.size,
            height: fit.size,
          },
          fall !== 0
            ? {
                transformOrigin: fall > 0 ? '80% 92%' : '20% 92%',
                transform: [{ rotate: `${fall * 84}deg` }],
                ...(moves && fallDelay !== null
                  ? {
                      animationName: falling!,
                      animationDuration: 900,
                      animationDelay: fallDelay,
                      animationFillMode: 'backwards',
                      animationTimingFunction: CSS_EASE_IN_OUT,
                    }
                  : null),
              }
            : {
                transformOrigin: '50% 90%',
                transform: [
                  { translateY: lifted ? -cell * 0.08 : 0 },
                  { scale: lifted ? 1.08 : 1 },
                ],
                transitionProperty: 'transform',
                transitionDuration: moves ? 140 : 0,
                transitionTimingFunction: CSS_EASE_OUT,
              },
        ]}
      >
        <PieceArt piece={piece} size={fit.size} colors={colors} />
      </Animated.View>
    </View>
  );
});

/** A taken piece: it stands until the mover comes down on it, then topples and fades. */
const TakenPiece = memo(function TakenPiece({
  piece,
  left,
  top,
  cell,
  delay,
  colors,
}: {
  piece: number;
  left: number;
  top: number;
  cell: number;
  delay: number;
  colors: ChessColors;
}) {
  const fit = pieceFit(cell);
  const progress = useProgress(true, 260, delay, EASE_OUT);
  const topple = useAnimatedStyle(() => {
    const t = progress.get();
    return {
      opacity: 1 - t,
      transform: [
        { translateY: cell * 0.12 * t },
        { rotate: `${-28 * t}deg` },
        { scale: 1 - 0.28 * t },
      ],
    };
  });
  return (
    <Animated.View
      pointerEvents="none"
      style={[
        {
          position: 'absolute',
          left: left + fit.left,
          top: top + fit.top,
          width: fit.size,
          height: fit.size,
          transformOrigin: '50% 90%',
        },
        topple,
      ]}
    >
      <PieceArt piece={piece} size={fit.size} colors={colors} />
    </Animated.View>
  );
});

/** A ring that spreads from a square: where a piece was taken, or a pawn was promoted. */
function Burst({
  left,
  top,
  cell,
  delay,
  color,
}: {
  left: number;
  top: number;
  cell: number;
  delay: number;
  color: string;
}) {
  const progress = useProgress(true, 420, delay, EASE_OUT);
  const ring = useAnimatedStyle(() => {
    const t = progress.get();
    return {
      opacity: t <= 0 || t >= 1 ? 0 : 0.9 * (1 - t),
      transform: [{ scale: 0.45 + 0.95 * t }],
    };
  });
  return (
    <Animated.View
      pointerEvents="none"
      style={[
        {
          position: 'absolute',
          left: left + cell * 0.05,
          top: top + cell * 0.05,
          width: cell * 0.9,
          height: cell * 0.9,
          borderRadius: cell,
          borderWidth: Math.max(2, cell * 0.06),
          borderColor: color,
        },
        ring,
      ]}
    />
  );
}

/** The red glow under a king in check; it pulses a few times when the check is new. */
function CheckGlow({
  left,
  top,
  cell,
  delay,
  colors,
}: {
  left: number;
  top: number;
  cell: number;
  /** Pulse after this long (null: just glow). */
  delay: number | null;
  colors: ChessColors;
}) {
  const size = cell * 1.2;
  return (
    <Animated.View
      pointerEvents="none"
      style={[
        {
          position: 'absolute',
          left: left - cell * 0.1,
          top: top - cell * 0.1,
          width: size,
          height: size,
        },
        delay !== null
          ? {
              animationName: PULSE,
              animationDuration: 650,
              animationDelay: delay,
              animationIterationCount: 3,
              animationDirection: 'alternate',
              animationFillMode: 'backwards',
              animationTimingFunction: CSS_EASE_IN_OUT,
            }
          : null,
      ]}
    >
      <Svg width={size} height={size} viewBox="0 0 100 100">
        <Defs>
          <RadialGradient id="pd-chess-check">
            <Stop offset="0" stopColor={colors.check} />
            <Stop offset="0.55" stopColor={colors.check} stopOpacity={0.55} />
            <Stop offset="1" stopColor={colors.check} stopOpacity={0} />
          </RadialGradient>
        </Defs>
        <Circle cx={50} cy={50} r={50} fill="url(#pd-chess-check)" />
      </Svg>
    </Animated.View>
  );
}

/** A dot for a move, a ring round a piece the move takes; they pop in with the pick. */
const Hint = memo(function Hint({
  left,
  top,
  cell,
  capture,
  pop,
  color,
}: {
  left: number;
  top: number;
  cell: number;
  capture: boolean;
  pop: boolean;
  color: string;
}) {
  return (
    <View
      pointerEvents="none"
      style={{
        position: 'absolute',
        left,
        top,
        width: cell,
        height: cell,
        alignItems: 'center',
        justifyContent: 'center',
      }}
    >
      <Animated.View
        style={[
          capture
            ? {
                width: cell * 0.94,
                height: cell * 0.94,
                borderRadius: cell,
                borderWidth: cell * 0.08,
                borderColor: color,
              }
            : { width: cell * 0.3, height: cell * 0.3, borderRadius: cell, backgroundColor: color },
          pop
            ? {
                animationName: POP_IN,
                animationDuration: 180,
                animationTimingFunction: CSS_EASE_OUT,
              }
            : null,
        ]}
      />
    </View>
  );
});

// ---- The board --------------------------------------------------------------------------------

export function ChessBoard({
  state,
  you,
  legal,
  last,
  onMove,
  size,
  dark,
  moves,
  pace,
}: TurnBoardProps<ChessState, ChessMove>) {
  const colors = gameBoardColors(dark).chess;
  const unit = size / CHESS_BOARD.width;
  const cell = CHESS_BOARD.cell * unit;
  const inset = CHESS_BOARD.frame * unit;
  const area = cell * 8;
  const whiteBottom = you < 0 || chessSideOf(state, you) === 'white';
  const position = useMemo(() => chessPosition(state), [state.fen]);
  const plies = useMemo(() => legal.filter((m): m is Ply => !('acceptDraw' in m)), [legal]);
  const movable = useMemo(() => new Set(plies.map((m) => m.from)), [plies]);
  const [selected, setSelected] = useState<number | null>(null);
  const [promoting, setPromoting] = useState<{ from: number; to: number } | null>(null);
  const [dragFrom, setDragFrom] = useState<number | null>(null);
  // With a screen reader each square is a button; otherwise one pan handles taps and drags.
  const screenReader = useScreenReader();
  // A new position clears any half-made move.
  const seenFen = useRef(state.fen);
  if (seenFen.current !== state.fen) {
    seenFen.current = state.fen;
    if (selected !== null) setSelected(null);
    if (promoting) setPromoting(null);
  }

  const colOf = (sq: number) => (whiteBottom ? sq & 7 : 7 - (sq & 7));
  const rowOf = (sq: number) => (whiteBottom ? 7 - (sq >> 3) : sq >> 3);
  const xy = (sq: number) => ({ x: colOf(sq) * cell, y: rowOf(sq) * cell });
  const centre = (sq: number) => ({ x: (colOf(sq) + 0.5) * cell, y: (rowOf(sq) + 0.5) * cell });
  const squareAt = (x: number, y: number): number | null => {
    const col = Math.floor(x / cell);
    const row = Math.floor(y / cell);
    if (col < 0 || col > 7 || row < 0 || row > 7) return null;
    return whiteBottom ? (7 - row) * 8 + col : row * 8 + (7 - col);
  };

  // The move just made, as the board shows it. A move the user dropped by dragging only settles.
  const dropped = useRef<{ from: number; to: number; dx: number; dy: number; at: number } | null>(
    null,
  );
  const flight = useMemo(() => {
    if (!last || last.kind !== 'move' || last.state.fen !== state.fen) return null;
    const motion = chessMotion(last.before, last.state, pace.hop);
    if (!motion) return null;
    const mover = motion.glides[0]!;
    const drop = dropped.current;
    const placed =
      drop && drop.from === mover.from && drop.to === mover.to && Date.now() - drop.at < 600
        ? { dx: drop.dx, dy: drop.dy }
        : null;
    return { id: last.id, motion, placed, over: last.state.ranks !== null };
  }, [last, state.fen, pace.hop]);

  // Wooden sounds as pieces land (a restored game is silent).
  const heard = useRef(last?.id ?? 0);
  useEffect(() => {
    if (!flight || flight.id === heard.current) return;
    heard.current = flight.id;
    const { motion, placed } = flight;
    const lands = !moves || placed ? 0 : motion.lands;
    const timers = [setTimeout(() => playGameSound(motion.taken ? 'take' : 'place'), lands)];
    const rook = motion.glides[1];
    if (rook && moves) {
      timers.push(setTimeout(() => playGameSound('place'), rook.delay + rook.ms));
    }
    if (motion.check && !flight.over) {
      timers.push(setTimeout(() => playGameSound('check'), lands + 90));
    }
    return () => timers.forEach(clearTimeout);
  }, [flight, moves]);

  const tryMove = (from: number, to: number, drop?: { dx: number; dy: number }): boolean => {
    const options = plies.filter((m) => m.from === from && m.to === to);
    if (options.length === 0) return false;
    if (options.some((m) => m.promotion)) setPromoting({ from, to });
    else {
      dropped.current = drop ? { from, to, ...drop, at: Date.now() } : null;
      haptic('light');
      onMove({ from, to });
    }
    setSelected(null);
    return true;
  };

  // ---- Touch: down picks or marks a move, up commits; a drag carries the piece. ----
  const press = useRef<'move' | 'pick' | 'again' | 'none'>('none');
  const down = (sq: number) => {
    // A piece still on its way home from an earlier drag lands at once.
    if (dragFrom !== null) setDragFrom(null);
    if (sq >= 0 && selected !== null && sq !== selected) {
      if (plies.some((m) => m.from === selected && m.to === sq)) {
        press.current = 'move';
        return;
      }
    }
    if (sq >= 0 && movable.has(sq)) {
      press.current = sq === selected ? 'again' : 'pick';
      if (sq !== selected) {
        setSelected(sq);
        haptic('selection');
      }
      return;
    }
    press.current = 'none';
  };
  const tapUp = (sq: number) => {
    const kind = press.current;
    press.current = 'none';
    if (kind === 'move' && selected !== null) tryMove(selected, sq);
    else if (kind === 'again' || kind === 'none') setSelected(null);
  };

  const held = useSharedValue(-1);
  const dragging = useSharedValue(false);
  const dragX = useSharedValue(0);
  const dragY = useSharedValue(0);
  // Where the finger touched the piece, relative to its square's centre: the piece slides from
  // its square to under the finger as it lifts.
  const offX = useSharedValue(0);
  const offY = useSharedValue(0);
  const lift = useSharedValue(0);

  const endDrag = () => {
    setDragFrom(null);
    setSelected(null);
  };
  const beginDrag = (sq: number) => {
    setDragFrom(sq);
    if (selected !== sq) setSelected(sq);
  };
  const release = (start: number, x: number, y: number, dragged: boolean, canceled: boolean) => {
    if (!dragged) {
      tapUp(start);
      return;
    }
    press.current = 'none';
    const end = squareAt(x, y);
    if (!canceled && start >= 0 && end !== null && end !== start) {
      const c = centre(end);
      if (tryMove(start, end, { dx: x - c.x, dy: y - c.y })) {
        setDragFrom(null);
        return;
      }
    }
    // Back to its square, put down.
    if (!moves || start < 0) {
      lift.set(0);
      endDrag();
      return;
    }
    const home = centre(start);
    offX.set(0);
    offY.set(0);
    dragX.set(withSpring(home.x, HOME));
    dragY.set(withSpring(home.y, HOME));
    lift.set(
      withSpring(0, HOME, (finished) => {
        'worklet';
        if (finished) scheduleOnRN(endDrag);
      }),
    );
  };

  const canDrag = Array.from({ length: 64 }, (_, sq) => movable.has(sq));
  const pan = usePanGesture({
    enabled: !screenReader && promoting === null,
    minDistance: 5,
    onBegin: (event) => {
      'worklet';
      const col = Math.floor(event.x / cell);
      const row = Math.floor(event.y / cell);
      const inside = col >= 0 && col < 8 && row >= 0 && row < 8;
      const sq = !inside ? -1 : whiteBottom ? (7 - row) * 8 + col : row * 8 + (7 - col);
      held.set(sq);
      dragging.set(false);
      lift.set(0);
      dragX.set(event.x);
      dragY.set(event.y);
      offX.set(event.x - (col + 0.5) * cell);
      offY.set(event.y - (row + 0.5) * cell);
      scheduleOnRN(down, sq);
    },
    onActivate: () => {
      'worklet';
      const sq = held.get();
      if (sq < 0 || !canDrag[sq]) return;
      dragging.set(true);
      lift.set(withTiming(1, { duration: 140 }));
      scheduleOnRN(beginDrag, sq);
    },
    onUpdate: (event) => {
      'worklet';
      if (!dragging.get()) return;
      dragX.set(event.x);
      dragY.set(event.y);
    },
    onFinalize: (event) => {
      'worklet';
      scheduleOnRN(release, held.get(), dragX.get(), dragY.get(), dragging.get(), event.canceled);
      dragging.set(false);
    },
  });

  const dragStyle = useAnimatedStyle(() => {
    const up = lift.get();
    return {
      transform: [
        { translateX: dragX.get() - offX.get() * (1 - up) - cell / 2 },
        { translateY: dragY.get() - offY.get() * (1 - up) - cell / 2 - up * cell * 0.7 },
        { scale: 1 + up * 0.25 },
      ],
    };
  });
  const dragShadowStyle = useAnimatedStyle(() => {
    const up = lift.get();
    return {
      opacity: 1 - up * 0.4,
      transform: [
        { translateX: dragX.get() - offX.get() * (1 - up) - cell / 2 },
        { translateY: dragY.get() - offY.get() * (1 - up) - cell / 2 },
        { scale: 1 + up * 0.12 },
      ],
    };
  });
  const targetStyle = useAnimatedStyle(() => {
    const col = Math.floor(dragX.get() / cell);
    const row = Math.floor(dragY.get() / cell);
    const inside = dragging.get() && col >= 0 && col < 8 && row >= 0 && row < 8;
    return {
      opacity: inside ? 1 : 0,
      transform: [
        { translateX: Math.max(0, Math.min(7, col)) * cell },
        { translateY: Math.max(0, Math.min(7, row)) * cell },
      ],
    };
  });

  // ---- What to draw ----
  const focus = dragFrom ?? selected;
  const targets = new Map<number, boolean>();
  if (focus !== null) {
    for (const m of plies) {
      if (m.from === focus) {
        const takes =
          position.pieceAt(m.to) !== 0 ||
          (Math.abs(position.pieceAt(m.from)) === PAWN && (m.from & 7) !== (m.to & 7));
        targets.set(m.to, takes);
      }
    }
  }
  const sideToMove = position.side === 1 ? 1 : -1;
  const kingOf = (side: number) => {
    for (let sq = 0; sq < 64; sq++) if (position.pieceAt(sq) === side * KING) return sq;
    return -1;
  };
  const checkSquare = !state.ranks && position.inCheck() ? kingOf(sideToMove) : -1;
  // A mated or resigning king lies down.
  const fallenSquare =
    state.end === 'checkmate'
      ? kingOf(sideToMove)
      : state.end === 'resigned'
        ? kingOf(chessSideOf(state, Math.max(0, state.left.indexOf(true))) === 'white' ? 1 : -1)
        : -1;
  const fallDelay =
    last && last.state.fen === state.fen && last.state.ranks
      ? last.kind === 'leave'
        ? 150
        : flight
          ? flight.motion.lands + 250
          : null
      : null;

  const flying = moves && flight ? flight : null;
  const landing = new Set(flying?.motion.glides.map((g) => g.to) ?? []);
  const order: number[] = [];
  for (let row = 0; row < 8; row++) {
    for (let col = 0; col < 8; col++) {
      order.push(whiteBottom ? (7 - row) * 8 + col : row * 8 + (7 - col));
    }
  }
  const still = order.filter(
    (sq) => position.pieceAt(sq) !== 0 && sq !== dragFrom && !landing.has(sq),
  );
  const shadowSpots = still.map((sq) => `${colOf(sq)},${rowOf(sq)}`).join(';');
  const lastMove = state.lastMove;
  const taken = flying?.motion.taken ?? null;

  return (
    <View
      accessibilityLabel={`Chess board, ${whiteBottom ? 'White' : 'Black'} at the bottom`}
      style={{ width: size, height: CHESS_BOARD.height * unit }}
    >
      <BoardSurface width={size} whiteBottom={whiteBottom} colors={colors} />
      <GestureDetector gesture={pan}>
        <View
          collapsable={false}
          style={{ position: 'absolute', left: inset, top: inset, width: area, height: area }}
        >
          {lastMove &&
            [lastMove.from, lastMove.to].map((sq) => (
              <View
                key={`l${sq}`}
                pointerEvents="none"
                style={{
                  position: 'absolute',
                  ...xyStyle(xy(sq), cell),
                  backgroundColor: colors.lastMove,
                }}
              />
            ))}
          {focus !== null && (
            <View
              pointerEvents="none"
              style={{
                position: 'absolute',
                ...xyStyle(xy(focus), cell),
                backgroundColor: colors.selected,
              }}
            />
          )}
          {checkSquare >= 0 && (
            <CheckGlow
              key={`c${flight?.id ?? 0}`}
              left={xy(checkSquare).x}
              top={xy(checkSquare).y}
              cell={cell}
              delay={moves && flight ? flight.motion.lands : null}
              colors={colors}
            />
          )}
          <ShadowLayer spots={shadowSpots} area={area} colors={colors} />
          {[...targets].map(([sq, takes]) => (
            <Hint
              key={`h${focus}-${sq}`}
              left={xy(sq).x}
              top={xy(sq).y}
              cell={cell}
              capture={takes}
              pop={moves}
              color={colors.hint}
            />
          ))}
          {still.map((sq) => (
            <StillPiece
              key={`p${sq}`}
              piece={position.pieceAt(sq)}
              left={xy(sq).x}
              top={xy(sq).y}
              cell={cell}
              lifted={sq === selected && dragFrom === null}
              fall={sq === fallenSquare ? (colOf(sq) === 7 ? -1 : 1) : 0}
              fallDelay={sq === fallenSquare ? fallDelay : null}
              moves={moves}
              colors={colors}
            />
          ))}
          {flying && taken && (
            <TakenPiece
              key={`t${flying.id}`}
              piece={taken.piece}
              left={xy(taken.square).x}
              top={xy(taken.square).y}
              cell={cell}
              delay={flying.placed ? 0 : chessTakeAt(flying.motion)}
              colors={colors}
            />
          )}
          {flying?.motion.glides.map((glide, i) => {
            const at = xy(glide.to);
            const from = xy(glide.from);
            return (
              <FlyingPiece
                key={`f${flying.id}-${i}`}
                glide={glide}
                dx={from.x - at.x}
                dy={from.y - at.y}
                cell={cell}
                left={at.x}
                top={at.y}
                promotion={i === 0 ? flying.motion.promotion : null}
                placed={i === 0 ? flying.placed : null}
                colors={colors}
              />
            );
          })}
          {flying && (taken || flying.motion.promotion !== null) && (
            <Burst
              key={`b${flying.id}`}
              left={xy(flying.motion.glides[0]!.to).x}
              top={xy(flying.motion.glides[0]!.to).y}
              cell={cell}
              delay={flying.placed ? 0 : chessBurstAt(flying.motion)}
              color={colors.burst}
            />
          )}
          {dragFrom !== null && (
            <>
              <Animated.View
                pointerEvents="none"
                style={[
                  {
                    position: 'absolute',
                    left: 0,
                    top: 0,
                    width: cell,
                    height: cell,
                    borderWidth: Math.max(2, cell * 0.06),
                    borderColor: colors.target,
                  },
                  targetStyle,
                ]}
              />
              <Animated.View
                pointerEvents="none"
                style={[
                  { position: 'absolute', left: 0, top: 0, width: cell, height: cell },
                  dragShadowStyle,
                ]}
              >
                <View style={fitStyle(cell)}>
                  <ShadowArt size={pieceFit(cell).size} colors={colors} />
                </View>
              </Animated.View>
              <Animated.View
                pointerEvents="none"
                style={[
                  { position: 'absolute', left: 0, top: 0, width: cell, height: cell },
                  dragStyle,
                ]}
              >
                <View style={fitStyle(cell)}>
                  <PieceArt
                    piece={position.pieceAt(dragFrom)}
                    size={pieceFit(cell).size}
                    colors={colors}
                  />
                </View>
              </Animated.View>
            </>
          )}
        </View>
      </GestureDetector>
      {screenReader && (
        <View style={{ position: 'absolute', left: inset, top: inset, width: area, height: area }}>
          {Array.from({ length: 64 }, (_, sq) => {
            const isTarget = targets.has(sq);
            if (!movable.has(sq) && !isTarget) return null;
            const value = position.pieceAt(sq);
            const label = `${squareName(sq)}${value ? `, ${value > 0 ? 'white' : 'black'} ${PIECE_NAMES[Math.abs(value)]}` : ''}`;
            return (
              <Tap
                key={`a${sq}`}
                accessibilityRole="button"
                accessibilityLabel={isTarget ? `Move to ${label}` : `${label}. Pick it up`}
                onPress={() => {
                  if (selected !== null && tryMove(selected, sq)) return;
                  setSelected(movable.has(sq) && sq !== selected ? sq : null);
                }}
                style={{ position: 'absolute', ...xyStyle(xy(sq), cell) }}
              />
            );
          })}
        </View>
      )}
      {promoting && (
        <PromotionPicker
          square={xy(promoting.to)}
          below={rowOf(promoting.to) < 4}
          side={position.side === 1 ? 1 : -1}
          inset={inset}
          cell={cell}
          moves={moves}
          colors={colors}
          onPick={(type) => {
            haptic('light');
            onMove({ ...promoting, promotion: type });
            setPromoting(null);
          }}
          onCancel={() => setPromoting(null)}
        />
      )}
    </View>
  );
}

const xyStyle = (at: { x: number; y: number }, cell: number) => ({
  left: at.x,
  top: at.y,
  width: cell,
  height: cell,
});

function fitStyle(cell: number) {
  const fit = pieceFit(cell);
  return {
    position: 'absolute',
    left: fit.left,
    top: fit.top,
    width: fit.size,
    height: fit.size,
  } as const;
}

/** The pieces a pawn can become, in a column from the square it reaches; anywhere else cancels. */
function PromotionPicker({
  square,
  below,
  side,
  inset,
  cell,
  moves,
  colors,
  onPick,
  onCancel,
}: {
  square: { x: number; y: number };
  /** The column runs down from the square (the square is near the top). */
  below: boolean;
  side: 1 | -1;
  inset: number;
  cell: number;
  moves: boolean;
  colors: ChessColors;
  onPick: (type: number) => void;
  onCancel: () => void;
}) {
  return (
    <View
      accessibilityViewIsModal
      style={{ position: 'absolute', left: inset, top: inset, width: cell * 8, height: cell * 8 }}
    >
      <Tap
        accessibilityLabel="Cancel the promotion"
        scaleTo={1}
        onPress={onCancel}
        style={{ position: 'absolute', inset: 0, backgroundColor: 'rgba(12, 6, 2, 0.5)' }}
      />
      {PROMOTIONS.map((type, i) => (
        <Animated.View
          key={type}
          style={[
            {
              position: 'absolute',
              left: square.x,
              top: square.y + (below ? i : -i) * cell,
              width: cell,
              height: cell,
              padding: cell * 0.04,
            },
            moves
              ? {
                  animationName: POP_IN,
                  animationDuration: 200,
                  animationDelay: i * 35,
                  animationFillMode: 'backwards',
                  animationTimingFunction: CSS_EASE_OUT,
                }
              : null,
          ]}
        >
          <Tap
            accessibilityRole="button"
            accessibilityLabel={`Promote to a ${PIECE_NAMES[type]}`}
            feedback="selection"
            onPress={() => onPick(type)}
            style={{
              flex: 1,
              borderRadius: cell * 0.2,
              backgroundColor: colors.light,
              borderWidth: 2,
              borderColor: colors.burst,
              alignItems: 'center',
              justifyContent: 'center',
              boxShadow: '0 3px 8px rgba(0, 0, 0, 0.35)',
            }}
          >
            <PieceArt piece={side * type} size={cell * 0.84} colors={colors} />
          </Tap>
        </Animated.View>
      ))}
    </View>
  );
}
