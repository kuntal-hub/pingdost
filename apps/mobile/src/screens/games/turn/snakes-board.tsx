// Snakes and Ladders on the phone (Phase 43): a checkered 10 by 10 board with numbered squares,
// the goal (square 100) in gold with a trophy, ladders and snakes drawn in code (PingDost's own
// layout, the same in every game), and a piece per player. Pieces start
// below the board; after a roll the mover's piece hops square by square, then climbs or slides.
import { memo, type ReactNode } from 'react';
import { View, type StyleProp, type ViewStyle } from 'react-native';
import Animated, { Easing, useAnimatedStyle } from 'react-native-reanimated';
import Svg, { Circle, G, Line, Path, Rect, Text as SvgText } from 'react-native-svg';

import { Text } from '@/components/text';
import { useProgress } from '@/theme/motion';
import {
  LADDERS,
  SNAKES,
  SNAKES_COLOR_NAMES,
  SNAKES_COLORS,
  SNAKES_FINISH,
  SNAKES_GOAL_LAYOUT,
  SNAKES_TROPHY,
  snakesPath,
  snakesSquareAt,
  type SnakesState,
} from '@pingdost/games';
import { gameBoardColors } from '@pingdost/ui-tokens';

import type { TurnBoardProps } from './board-props';
import { ShapeGlyph } from '../shape';

/** The board's rounded corners. */
const BOARD_RADIUS = 14;

interface Point {
  x: number;
  y: number;
}

function center(square: number, cell: number): Point {
  const { row, col } = snakesSquareAt(square);
  return { x: col * cell + cell / 2, y: row * cell + cell / 2 };
}

const glide = Easing.bezierFn(0.77, 0, 0.175, 1);

/**
 * A player's piece. The mover goes along `points` (its top-left, px): one hop per square for the
 * first `walked` legs, rising in an arc like a Ludo piece, then a glide up the ladder or down the
 * snake. One UI-thread clock that starts as it mounts drives it all (CHANGES 2026-12-03): the CSS
 * walk it replaces slid flat from square to square and showed the piece at its end for a frame.
 */
function Token({
  label,
  points,
  durations,
  walked,
  lift,
  style,
  children,
}: {
  label: string;
  points: Point[];
  /** Each leg's time (ms); none: it stands at the last point. */
  durations: number[];
  walked: number;
  lift: number;
  style: StyleProp<ViewStyle>;
  children: ReactNode;
}) {
  const total = durations.reduce((sum, ms) => sum + ms, 0);
  const clock = useProgress(total > 0, total, 0, Easing.linear, total);
  const xs = points.map((p) => p.x);
  const ys = points.map((p) => p.y);
  const way = useAnimatedStyle(() => {
    const t = clock.get();
    const legs = durations.length;
    if (legs === 0 || t >= total) {
      return {
        transform: [
          { translateX: xs[xs.length - 1]! },
          { translateY: ys[ys.length - 1]! },
          { scale: 1 },
        ],
      };
    }
    let leg = 0;
    let start = 0;
    while (leg < legs - 1 && t >= start + durations[leg]!) {
      start += durations[leg]!;
      leg++;
    }
    const f = Math.min(1, Math.max(0, (t - start) / durations[leg]!));
    const hop = leg < walked;
    const e = hop ? f : glide(f);
    const up = hop ? 4 * f * (1 - f) : 0;
    return {
      transform: [
        { translateX: xs[leg]! + (xs[leg + 1]! - xs[leg]!) * e },
        { translateY: ys[leg]! + (ys[leg + 1]! - ys[leg]!) * e - lift * up },
        { scale: 1 + 0.14 * up },
      ],
    };
  });
  return (
    <Animated.View accessibilityLabel={label} style={[style, way]}>
      {children}
    </Animated.View>
  );
}

/** Square 100, the goal: a gold square with a frame, a trophy and its number. */
function Goal({ x, y, cell, dark }: { x: number; y: number; cell: number; dark: boolean }) {
  const colors = gameBoardColors(dark);
  const { trophy, number, frame } = SNAKES_GOAL_LAYOUT;
  const inset = frame.inset * cell;
  const scale = (trophy.size * cell) / SNAKES_TROPHY.box;
  return (
    <G>
      <Rect x={x} y={y} width={cell} height={cell} fill={colors.goal} />
      <Rect
        x={x + inset}
        y={y + inset}
        width={cell - 2 * inset}
        height={cell - 2 * inset}
        rx={Math.max(0, BOARD_RADIUS - inset)}
        fill="none"
        stroke={colors.goalInk}
        strokeWidth={frame.width * cell}
      />
      <G transform={`translate(${x + trophy.x * cell} ${y + trophy.y * cell}) scale(${scale})`}>
        <Path d={SNAKES_TROPHY.fill} fill={colors.goalInk} />
        <Path
          d={SNAKES_TROPHY.handles}
          fill="none"
          stroke={colors.goalInk}
          strokeWidth={SNAKES_TROPHY.handleWidth}
          strokeLinecap="round"
          strokeLinejoin="round"
        />
      </G>
      <SvgText
        x={x + number.x * cell}
        y={y + number.y * cell}
        fontSize={number.size * cell}
        fontWeight="bold"
        textAnchor="middle"
        fill={colors.goalInk}
      >
        {SNAKES_FINISH}
      </SvgText>
    </G>
  );
}

/** The whole board as one drawing, drawn again only when its size or the theme changes. */
const Board = memo(function Board({ size, dark }: { size: number; dark: boolean }) {
  const colors = gameBoardColors(dark);
  const cell = size / 10;
  return (
    <Svg width={size} height={size}>
      {Array.from({ length: 100 }, (_, i) => {
        const square = i + 1;
        const { row, col } = snakesSquareAt(square);
        if (square === SNAKES_FINISH) {
          return <Goal key={square} x={col * cell} y={row * cell} cell={cell} dark={dark} />;
        }
        return (
          <G key={square}>
            <Rect
              x={col * cell}
              y={row * cell}
              width={cell}
              height={cell}
              fill={(row + col) % 2 === 0 ? colors.cell : colors.cellAlt}
            />
            <SvgText
              x={col * cell + 3}
              y={row * cell + cell * 0.3}
              fontSize={cell * 0.24}
              fill={colors.label}
            >
              {square}
            </SvgText>
          </G>
        );
      })}
      {LADDERS.map(([from, to]) => {
        const a = center(from, cell);
        const b = center(to, cell);
        const dx = b.x - a.x;
        const dy = b.y - a.y;
        const length = Math.hypot(dx, dy);
        const px = (-dy / length) * cell * 0.17;
        const py = (dx / length) * cell * 0.17;
        const rungs = Math.max(2, Math.floor(length / (cell * 0.45)));
        return (
          <G key={`l${from}`}>
            {[-1, 1].map((side) => (
              <Line
                key={side}
                x1={a.x + px * side}
                y1={a.y + py * side}
                x2={b.x + px * side}
                y2={b.y + py * side}
                stroke={colors.ladder}
                strokeWidth={cell * 0.08}
                strokeLinecap="round"
              />
            ))}
            {Array.from({ length: rungs }, (_, k) => {
              const t = (k + 0.5) / rungs;
              const x = a.x + dx * t;
              const y = a.y + dy * t;
              return (
                <Line
                  key={k}
                  x1={x - px}
                  y1={y - py}
                  x2={x + px}
                  y2={y + py}
                  stroke={colors.ladder}
                  strokeWidth={cell * 0.06}
                  strokeLinecap="round"
                />
              );
            })}
          </G>
        );
      })}
      {SNAKES.map(([head, tail], k) => {
        const a = center(head, cell);
        const b = center(tail, cell);
        const dx = b.x - a.x;
        const dy = b.y - a.y;
        const length = Math.hypot(dx, dy);
        const wave = Math.min(cell * 0.9, length * 0.22);
        const px = (-dy / length) * wave;
        const py = (dx / length) * wave;
        const path = `M ${a.x} ${a.y} C ${a.x + dx / 3 + px} ${a.y + dy / 3 + py}, ${a.x + (2 * dx) / 3 - px} ${a.y + (2 * dy) / 3 - py}, ${b.x} ${b.y}`;
        const color = colors.snakes[k % colors.snakes.length]!;
        const ex = (dx / length) * cell * 0.08;
        const ey = (dy / length) * cell * 0.08;
        return (
          <G key={`s${head}`}>
            <Path
              d={path}
              stroke={color}
              strokeWidth={cell * 0.26}
              strokeLinecap="round"
              fill="none"
            />
            <Path
              d={path}
              stroke={colors.cell}
              strokeOpacity={0.45}
              strokeWidth={cell * 0.06}
              strokeDasharray={`${cell * 0.12} ${cell * 0.18}`}
              fill="none"
            />
            <Circle cx={a.x} cy={a.y} r={cell * 0.22} fill={color} />
            {[-1, 1].map((side) => (
              <Circle
                key={side}
                cx={a.x - ex + (py / wave) * cell * 0.09 * side}
                cy={a.y - ey - (px / wave) * cell * 0.09 * side}
                r={cell * 0.05}
                fill={colors.cell}
              />
            ))}
          </G>
        );
      })}
    </Svg>
  );
});

export function SnakesBoard({
  state,
  last,
  size,
  dark,
  moves,
  pace,
}: TurnBoardProps<SnakesState, never>) {
  const colors = gameBoardColors(dark);
  const cell = size / 10;
  const strip = cell * 1.1;
  const token = cell * 0.56;
  // Pieces sharing a square sit side by side.
  const spot = (seat: number, square: number) => {
    if (square === 0) return { x: cell * (1 + seat * 1.4), y: size + strip / 2 };
    const sharing = state.positions.flatMap((p, s) => (p === square && !state.left[s] ? [s] : []));
    const c = center(square, cell);
    if (sharing.length <= 1) return c;
    const k = sharing.indexOf(seat);
    return {
      x: c.x + (k % 2 === 0 ? -1 : 1) * cell * 0.18,
      y: c.y + (k < 2 ? -1 : 1) * cell * 0.16,
    };
  };
  const mover = last?.kind === 'roll' && last.die !== undefined ? last.seat : -1;
  return (
    <View style={{ width: size, height: size + strip }}>
      <View style={{ borderRadius: BOARD_RADIUS, overflow: 'hidden' }}>
        <Board size={size} dark={dark} />
      </View>
      <Text
        className="absolute text-xs font-bold text-muted"
        style={{ left: 2, top: size + strip / 2 - 8 }}
      >
        Start
      </Text>
      {state.positions.map((square, seat) => {
        if (state.left[seat]) return null;
        const color = SNAKES_COLORS[seat] ?? 'red';
        const look = colors.players[color];
        const end = spot(seat, square);
        // The mover's way: hop square by square, then climb the ladder or slide down the snake.
        let points: Point[] = [end];
        let durations: number[] = [];
        let walked = 0;
        if (seat === mover && moves && last?.before) {
          const before = last.before;
          const path = snakesPath(before.positions[seat]!, last.die!, before.settings);
          const way = [
            spot(seat, before.positions[seat]!),
            ...path.walk.map((s) => center(s, cell)),
          ];
          // It ends where it rests (beside another piece on the square, say).
          if (path.jump) way.push(end);
          else way[way.length - 1] = end;
          if (way.length > 1) {
            points = way;
            walked = path.walk.length;
            durations = way.slice(1).map((_, k) => (k < walked ? pace.hop : pace.slide));
          }
        }
        return (
          <Token
            key={`${seat}-${seat === mover ? last?.id : 'still'}`}
            label={`${SNAKES_COLOR_NAMES[seat]} on ${square === 0 ? 'the start' : `square ${square}`}`}
            points={points.map((p) => ({ x: p.x - token / 2, y: p.y - token / 2 }))}
            durations={durations}
            walked={walked}
            lift={cell * 0.35}
            style={{
              position: 'absolute',
              left: 0,
              top: 0,
              width: token,
              height: token,
              borderRadius: token / 2,
              backgroundColor: look.fill,
              borderWidth: 2,
              borderColor: look.ring,
              alignItems: 'center',
              justifyContent: 'center',
              boxShadow: '0 2px 4px rgba(0, 0, 0, 0.35)',
              zIndex: seat === mover ? 2 : 1,
            }}
          >
            <ShapeGlyph color={color} size={token * 0.5} fill={look.on} />
          </Token>
        );
      })}
    </View>
  );
}
