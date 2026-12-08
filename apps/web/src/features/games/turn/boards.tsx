// The quick games' boards in the browser (Phase 43): SVG drawn from the game state, colors from
// ui-tokens, motion through `pd-*` classes (Calm and Off in styles.css) and, for the Snakes and
// Ladders walk, the Web Animations API. Every move target is a focusable button.
import { Play } from 'lucide-react';
import {
  memo,
  useLayoutEffect,
  useRef,
  type CSSProperties,
  type JSX,
  type KeyboardEvent,
  type MouseEvent as ReactMouseEvent,
} from 'react';

import { Button } from '@/components/ui/button';
import {
  C4_COLUMNS,
  C4_ROWS,
  connectFourColor,
  DOTS_COLOR_NAMES,
  DOTS_COLORS,
  DOTS_WALL,
  dotsLineAt,
  LADDERS,
  SNAKES,
  SNAKES_COLOR_NAMES,
  SNAKES_COLORS,
  SNAKES_FINISH,
  SNAKES_GOAL_LAYOUT,
  SNAKES_TROPHY,
  snakesPath,
  snakesSquareAt,
  ticTacToeMark,
  ticTacToeRoundLabel,
  type AnyTurnRules,
  type ConnectFourMove,
  type ConnectFourState,
  type DotsMove,
  type DotsState,
  type SnakesState,
  type TicTacToeMove,
  type TicTacToeState,
  type TurnCore,
  type TurnLast,
  type TurnPace,
} from '@pingdost/games';
import { gameBoardColors } from '@pingdost/ui-tokens';

import { CallBridgeBoard } from './call-bridge-board';
import { ChessBoard } from './chess-board';
import { LastCardBoard } from './last-card-board';
import { PokerBoard } from './poker-board';
import { TwentyNineBoard } from './twenty-nine-board';
import { ZoomBoard } from './zoom-board';
import { ShapeGlyph } from '../shape';

export interface TurnBoardProps<S extends TurnCore = TurnCore, M = unknown> {
  state: S;
  you: number;
  legal: readonly M[];
  last: TurnLast<S, M> | null;
  onMove: (move: M) => void;
  dark: boolean;
  animate: boolean;
  pace: TurnPace;
  /** Each seat's name as the players' strip shows it ("You", a friend, "Computer 2"). */
  names?: (seat: number) => string;
  /** The open step's time left (0–1) in games with a timer (card tables show it on the seat). */
  timeLeft?: number | null;
}

/** Enter or Space on a focusable SVG target. */
function pressKeys(run: () => void) {
  return (event: KeyboardEvent) => {
    if (event.key === 'Enter' || event.key === ' ') {
      event.preventDefault();
      run();
    }
  };
}

const ROWS = ['top', 'middle', 'bottom'];
const COLS = ['left', 'centre', 'right'];

export function TicTacToeBoard({
  state,
  legal,
  last,
  onMove,
  dark,
  pace,
}: TurnBoardProps<TicTacToeState, TicTacToeMove>) {
  const colors = gameBoardColors(dark);
  const open = new Set(legal.flatMap((m) => (m.next ? [] : [m.cell])));
  const next = legal.find((m) => m.next);
  const color = (seat: number) =>
    ticTacToeMark(state, seat) === 'X' ? colors.players.red.fill : colors.players.blue.fill;
  const mid = (i: number) => ({ x: (i % 3) * 100 + 50, y: Math.floor(i / 3) * 100 + 50 });
  const round = ticTacToeRoundLabel(state);
  const x = state.wins[state.first] ?? 0;
  const o = state.wins[1 - state.first] ?? 0;
  return (
    <div className="flex w-full flex-col gap-2">
      {round && (
        // A match of several rounds: the round and the score, X first, in the marks' colors.
        <div
          role="status"
          aria-label={`${round}. Rounds won: X ${x}, O ${o}`}
          className="flex items-center justify-between px-1"
        >
          <span className="text-sm font-bold text-muted">{round}</span>
          <span className="flex items-center gap-2 text-base font-bold">
            <span style={{ color: colors.players.red.fill }}>X {x}</span>
            <span className="text-sm font-normal text-muted">–</span>
            <span style={{ color: colors.players.blue.fill }}>{o} O</span>
          </span>
        </div>
      )}
      <div className="relative">
        <TicTacToeGrid
          state={state}
          open={open}
          last={last}
          onMove={onMove}
          color={color}
          mid={mid}
          cellColor={colors.cell}
          lineColor={colors.line}
          pace={pace}
        />
        {next && (
          // The finished round stays visible under a light veil until its next starter goes on.
          <div
            className="absolute inset-0 flex items-center justify-center rounded-[22px] p-8"
            style={{ backgroundColor: `${colors.cell}B3` }}
          >
            <Button autoFocus onClick={() => onMove(next)}>
              <Play aria-hidden size={18} />
              Start round {state.round + 1} (N)
            </Button>
          </div>
        )}
      </div>
    </div>
  );
}

function TicTacToeGrid({
  state,
  open,
  last,
  onMove,
  color,
  mid,
  cellColor,
  lineColor,
  pace,
}: {
  state: TicTacToeState;
  open: Set<number>;
  last: TurnLast<TicTacToeState, TicTacToeMove> | null;
  onMove: (move: TicTacToeMove) => void;
  color: (seat: number) => string;
  mid: (i: number) => { x: number; y: number };
  cellColor: string;
  lineColor: string;
  pace: TurnPace;
}) {
  const colors = { cell: cellColor, line: lineColor };
  return (
    <svg
      viewBox="0 0 300 300"
      className="w-full"
      role="group"
      aria-label="Tic-Tac-Toe board (keys 1–9)"
    >
      <rect width={300} height={300} rx={22} fill={colors.cell} />
      {[100, 200].map((k) => (
        <g key={k} stroke={colors.line} strokeWidth={4} strokeLinecap="round">
          <line x1={k} y1={12} x2={k} y2={288} />
          <line x1={12} y1={k} x2={288} y2={k} />
        </g>
      ))}
      {state.cells.map((owner, i) => {
        const { x, y } = mid(i);
        const label = `${ROWS[Math.floor(i / 3)]} ${COLS[i % 3]}`;
        if (owner < 0) {
          if (!open.has(i)) return null;
          return (
            <g
              key={i}
              role="button"
              tabIndex={0}
              aria-label={`${label}, empty. Play here`}
              className="pd-piece-target cursor-pointer"
              onClick={() => onMove({ cell: i })}
              onKeyDown={pressKeys(() => onMove({ cell: i }))}
            >
              <rect x={x - 50} y={y - 50} width={100} height={100} fill="transparent" />
              <rect
                x={x - 42}
                y={y - 42}
                width={84}
                height={84}
                rx={14}
                fill="none"
                stroke={colors.line}
                strokeWidth={3}
                className="pd-piece-focus"
              />
            </g>
          );
        }
        const fresh = !last?.move?.next && last?.move?.cell === i;
        const mark = ticTacToeMark(state, owner);
        return (
          <g
            key={`${i}-${fresh ? last?.id : 'old'}`}
            aria-label={`${label}, ${mark}`}
            role="img"
            className={fresh ? 'pd-mark-in' : undefined}
            style={fresh ? { animationDuration: `${pace.step}ms` } : undefined}
            stroke={color(owner)}
            strokeWidth={11}
            strokeLinecap="round"
            fill="none"
          >
            {mark === 'X' ? (
              <>
                <line x1={x - 28} y1={y - 28} x2={x + 28} y2={y + 28} />
                <line x1={x + 28} y1={y - 28} x2={x - 28} y2={y + 28} />
              </>
            ) : (
              <circle cx={x} cy={y} r={29} />
            )}
          </g>
        );
      })}
      {state.line && (
        <line
          x1={mid(state.line[0]!).x}
          y1={mid(state.line[0]!).y}
          x2={mid(state.line[2]!).x}
          y2={mid(state.line[2]!).y}
          stroke={color(state.cells[state.line[0]!]!)}
          strokeOpacity={0.55}
          strokeWidth={16}
          strokeLinecap="round"
          pathLength={1}
          className="pd-draw-line"
        />
      )}
    </svg>
  );
}

export function ConnectFourBoard({
  state,
  legal,
  last,
  onMove,
  dark,
  pace,
}: TurnBoardProps<ConnectFourState, ConnectFourMove>) {
  const colors = gameBoardColors(dark);
  const cell = 100;
  const pad = 20;
  const width = C4_COLUMNS * cell + pad * 2;
  const height = C4_ROWS * cell + pad * 2;
  const open = new Set(legal.map((m) => m.column));
  const winning = new Set(state.line ?? []);
  const lastIndex =
    last?.move !== undefined
      ? state.cells.findIndex((v, i) => i % C4_COLUMNS === last.move!.column && v >= 0)
      : -1;
  return (
    <svg
      viewBox={`0 0 ${width} ${height}`}
      className="w-full"
      role="group"
      aria-label="Connect Four board (keys 1–7)"
    >
      <rect width={width} height={height} rx={26} fill={colors.frame} />
      {state.cells.map((owner, i) => {
        const row = Math.floor(i / C4_COLUMNS);
        const col = i % C4_COLUMNS;
        const cx = pad + col * cell + cell / 2;
        const cy = pad + row * cell + cell / 2;
        const look = owner >= 0 ? colors.players[connectFourColor(state, owner)] : null;
        const fresh = i === lastIndex;
        return (
          <g key={i}>
            <circle cx={cx} cy={cy} r={41} fill={colors.board} />
            {look && (
              <g
                key={fresh ? `drop${last?.id}` : 'still'}
                className={fresh ? 'pd-drop' : undefined}
                style={
                  fresh
                    ? ({
                        '--pd-drop': `${-(cy + cell)}px`,
                        animationDuration: `${Math.max(180, pace.step * 0.7 + row * (pace.hop / 4))}ms`,
                      } as CSSProperties)
                    : undefined
                }
              >
                <circle
                  cx={cx}
                  cy={cy}
                  r={39}
                  fill={look.fill}
                  stroke={winning.has(i) ? colors.cell : look.ring}
                  strokeWidth={winning.has(i) ? 8 : 4}
                />
                <circle
                  cx={cx}
                  cy={cy}
                  r={24}
                  fill="none"
                  stroke={look.dark}
                  strokeOpacity={0.35}
                  strokeWidth={4}
                />
                <circle cx={cx - 12} cy={cy - 14} r={9} fill={look.light} opacity={0.55} />
              </g>
            )}
          </g>
        );
      })}
      {Array.from({ length: C4_COLUMNS }, (_, col) =>
        open.has(col) ? (
          <g
            key={col}
            role="button"
            tabIndex={0}
            aria-label={`Column ${col + 1}. Drop a disc`}
            className="pd-piece-target cursor-pointer"
            onClick={() => onMove({ column: col })}
            onKeyDown={pressKeys(() => onMove({ column: col }))}
          >
            <rect x={pad + col * cell} y={0} width={cell} height={height} fill="transparent" />
            <rect
              x={pad + col * cell + 6}
              y={8}
              width={cell - 12}
              height={height - 16}
              rx={20}
              fill="none"
              stroke={colors.cell}
              strokeWidth={4}
              className="pd-piece-focus"
            />
          </g>
        ) : null,
      )}
    </svg>
  );
}

export function DotsBoard({
  state,
  legal,
  last,
  onMove,
  dark,
  pace,
}: TurnBoardProps<DotsState, DotsMove>) {
  const colors = gameBoardColors(dark);
  const n = state.settings.size;
  const gap = 100;
  const pad = 30;
  const size = n * gap + pad * 2;
  const open = new Set(legal.map((m) => m.line));
  const before = last?.before;
  // Up to 8 by 8 every open line is a focusable button; bigger boards (up to 25 by 25) take
  // clicks on one layer and pick the nearest open line, and draw the hints as one path.
  const buttons = n <= DOTS_BUTTONS_UP_TO;
  const svg = useRef<SVGSVGElement | null>(null);
  const ends = (line: number) => {
    const at = dotsLineAt(n, line);
    const x1 = pad + at.col * gap;
    const y1 = pad + at.row * gap;
    return at.horizontal ? { x1, y1, x2: x1 + gap, y2: y1 } : { x1, y1, x2: x1, y2: y1 + gap };
  };
  const segment = (line: number) => {
    const e = ends(line);
    return `M${e.x1},${e.y1}L${e.x2},${e.y2}`;
  };
  let walls = '';
  let hints = '';
  state.lines.forEach((owner, line) => {
    if (owner === DOTS_WALL) walls += segment(line);
    else if (owner === -1 && !buttons && open.has(line)) hints += segment(line);
  });
  const pick = (event: ReactMouseEvent<SVGRectElement>) => {
    const matrix = svg.current?.getScreenCTM();
    if (!matrix) return;
    const point = new DOMPoint(event.clientX, event.clientY).matrixTransform(matrix.inverse());
    const fx = (point.x - pad) / gap;
    const fy = (point.y - pad) / gap;
    const candidates: { line: number; off: number }[] = [];
    const hr = Math.round(fy);
    const hc = Math.floor(fx);
    if (hr >= 0 && hr <= n && hc >= 0 && hc < n) {
      candidates.push({ line: hr * n + hc, off: Math.abs(fy - hr) });
    }
    const vc = Math.round(fx);
    const vr = Math.floor(fy);
    if (vc >= 0 && vc <= n && vr >= 0 && vr < n) {
      candidates.push({ line: n * (n + 1) + vr * (n + 1) + vc, off: Math.abs(fx - vc) });
    }
    const best = candidates
      .filter((c) => c.off < 0.4 && open.has(c.line))
      .sort((a, b) => a.off - b.off)[0];
    if (best) onMove({ line: best.line });
  };
  const zooms = n > DOTS_ZOOMS_ABOVE;
  const board = (
    <svg
      ref={svg}
      viewBox={`0 0 ${size} ${size}`}
      className="block w-full"
      role="group"
      aria-label={`Dots and Boxes board, ${n} by ${n} boxes${buttons ? '' : '. Click between two dots to draw a line'}`}
    >
      <rect width={size} height={size} rx={26} fill={colors.board} />
      {state.boxes.map((owner, box) => {
        if (owner < 0) return null;
        const color = DOTS_COLORS[owner] ?? 'red';
        const look = colors.players[color];
        const x = pad + (box % n) * gap;
        const y = pad + Math.floor(box / n) * gap;
        const fresh = before ? before.boxes[box] === -1 : false;
        return (
          <g
            key={`${box}-${fresh ? last?.id : 'old'}`}
            role="img"
            aria-label={`Box closed by ${DOTS_COLOR_NAMES[owner]}`}
            className={fresh ? 'pd-mark-in' : undefined}
            style={fresh ? { animationDuration: `${pace.step + 120}ms` } : undefined}
          >
            <rect x={x + 8} y={y + 8} width={gap - 16} height={gap - 16} rx={8} fill={look.soft} />
            <g transform={`translate(${x + gap / 2} ${y + gap / 2})`}>
              <ShapeGlyph color={color} size={40} fill={look.fill} />
            </g>
          </g>
        );
      })}
      {state.lines.map((owner, line) => {
        const e = ends(line);
        if (owner >= 0) {
          const look = colors.players[DOTS_COLORS[owner] ?? 'red'];
          const fresh = last?.move?.line === line;
          return (
            <line
              key={`${line}-${fresh ? last?.id : 'old'}`}
              {...e}
              pathLength={1}
              stroke={look.fill}
              strokeWidth={11}
              strokeLinecap="round"
              className={fresh ? 'pd-draw-line' : undefined}
              style={fresh ? { animationDuration: `${pace.step}ms` } : undefined}
            />
          );
        }
        if (!buttons || !open.has(line)) return null;
        const at = dotsLineAt(n, line);
        return (
          <g
            key={line}
            role="button"
            tabIndex={0}
            aria-label={`${at.horizontal ? 'Line across' : 'Line down'}, row ${at.row + 1}, column ${at.col + 1}`}
            className="pd-piece-target cursor-pointer"
            onClick={() => onMove({ line })}
            onKeyDown={pressKeys(() => onMove({ line }))}
          >
            <line {...e} stroke="transparent" strokeWidth={36} />
            <line
              {...e}
              stroke={colors.dot}
              strokeOpacity={0.3}
              strokeWidth={5}
              strokeDasharray="10 10"
              strokeLinecap="round"
            />
            <line
              {...e}
              stroke={colors.dot}
              strokeWidth={9}
              strokeLinecap="round"
              className="pd-piece-focus"
            />
          </g>
        );
      })}
      {walls !== '' && (
        // Starting walls belong to nobody: the dots' color, a little lighter than a player's line.
        <path
          d={walls}
          stroke={colors.dot}
          strokeOpacity={0.6}
          strokeWidth={9}
          strokeLinecap="round"
          fill="none"
          aria-hidden
        />
      )}
      {hints !== '' && (
        <path
          d={hints}
          stroke={colors.dot}
          strokeOpacity={0.3}
          strokeWidth={5}
          strokeDasharray="10 10"
          strokeLinecap="round"
          fill="none"
          aria-hidden
        />
      )}
      {Array.from({ length: (n + 1) * (n + 1) }, (_, i) => (
        <circle
          key={i}
          cx={pad + (i % (n + 1)) * gap}
          cy={pad + Math.floor(i / (n + 1)) * gap}
          r={9}
          fill={colors.dot}
        />
      ))}
      {!buttons && open.size > 0 && (
        <rect
          width={size}
          height={size}
          fill="transparent"
          className="cursor-pointer"
          onClick={pick}
          aria-hidden
        />
      )}
    </svg>
  );
  if (!zooms) return board;
  // Boards above 6 by 6 zoom and move (CHANGES 2026-12-08); `pick` reads the transformed board
  // through `getScreenCTM`, which includes the zoom.
  return (
    <ZoomBoard
      maxScale={Math.max(2.5, n / 4)}
      resetKey={n}
      label={`Board zoom. Ctrl + wheel or pinch to zoom, drag or scroll to move, + − 0 keys`}
    >
      {board}
    </ZoomBoard>
  );
}

/** Up to this size each open line of Dots and Boxes is its own button. */
const DOTS_BUTTONS_UP_TO = 8;
/** Dots and Boxes boards bigger than this zoom. */
const DOTS_ZOOMS_ABOVE = 6;

const CELL = 100;
/** The board's rounded corners (`pd-snakes-clip`). */
const BOARD_RADIUS = 24;

function center(square: number) {
  const { row, col } = snakesSquareAt(square);
  return { x: col * CELL + CELL / 2, y: row * CELL + CELL / 2 };
}

/** Square 100, the goal: a gold square with a frame, a trophy and its number. */
function SnakesGoal({ x, y, dark }: { x: number; y: number; dark: boolean }) {
  const colors = gameBoardColors(dark);
  const { trophy, number, frame } = SNAKES_GOAL_LAYOUT;
  const inset = frame.inset * CELL;
  return (
    <g>
      <rect x={x} y={y} width={CELL} height={CELL} fill={colors.goal} />
      <rect
        x={x + inset}
        y={y + inset}
        width={CELL - 2 * inset}
        height={CELL - 2 * inset}
        rx={BOARD_RADIUS - inset}
        fill="none"
        stroke={colors.goalInk}
        strokeWidth={frame.width * CELL}
      />
      <g
        transform={`translate(${x + trophy.x * CELL} ${y + trophy.y * CELL}) scale(${(trophy.size * CELL) / SNAKES_TROPHY.box})`}
        fill={colors.goalInk}
        stroke={colors.goalInk}
      >
        <path d={SNAKES_TROPHY.fill} stroke="none" />
        <path
          d={SNAKES_TROPHY.handles}
          fill="none"
          strokeWidth={SNAKES_TROPHY.handleWidth}
          strokeLinecap="round"
          strokeLinejoin="round"
        />
      </g>
      <text
        x={x + number.x * CELL}
        y={y + number.y * CELL}
        fontSize={number.size * CELL}
        fontWeight={700}
        textAnchor="middle"
        fill={colors.goalInk}
      >
        {SNAKES_FINISH}
      </text>
    </g>
  );
}

/** The board itself, drawn again only when the theme changes. */
const SnakesBoardArt = memo(function SnakesBoardArt({ dark }: { dark: boolean }) {
  const colors = gameBoardColors(dark);
  return (
    <g aria-hidden>
      {Array.from({ length: 100 }, (_, i) => {
        const square = i + 1;
        const { row, col } = snakesSquareAt(square);
        if (square === SNAKES_FINISH) {
          return <SnakesGoal key={square} x={col * CELL} y={row * CELL} dark={dark} />;
        }
        return (
          <g key={square}>
            <rect
              x={col * CELL}
              y={row * CELL}
              width={CELL}
              height={CELL}
              fill={(row + col) % 2 === 0 ? colors.cell : colors.cellAlt}
            />
            <text x={col * CELL + 6} y={row * CELL + 26} fontSize={22} fill={colors.label}>
              {square}
            </text>
          </g>
        );
      })}
      {LADDERS.map(([from, to]) => {
        const a = center(from);
        const b = center(to);
        const dx = b.x - a.x;
        const dy = b.y - a.y;
        const length = Math.hypot(dx, dy);
        const px = (-dy / length) * 17;
        const py = (dx / length) * 17;
        const rungs = Math.max(2, Math.floor(length / 45));
        return (
          <g key={`l${from}`} stroke={colors.ladder} strokeLinecap="round">
            {[-1, 1].map((side) => (
              <line
                key={side}
                x1={a.x + px * side}
                y1={a.y + py * side}
                x2={b.x + px * side}
                y2={b.y + py * side}
                strokeWidth={8}
              />
            ))}
            {Array.from({ length: rungs }, (_, k) => {
              const t = (k + 0.5) / rungs;
              const x = a.x + dx * t;
              const y = a.y + dy * t;
              return (
                <line key={k} x1={x - px} y1={y - py} x2={x + px} y2={y + py} strokeWidth={6} />
              );
            })}
          </g>
        );
      })}
      {SNAKES.map(([head, tail], k) => {
        const a = center(head);
        const b = center(tail);
        const dx = b.x - a.x;
        const dy = b.y - a.y;
        const length = Math.hypot(dx, dy);
        const wave = Math.min(90, length * 0.22);
        const px = (-dy / length) * wave;
        const py = (dx / length) * wave;
        const d = `M ${a.x} ${a.y} C ${a.x + dx / 3 + px} ${a.y + dy / 3 + py}, ${a.x + (2 * dx) / 3 - px} ${a.y + (2 * dy) / 3 - py}, ${b.x} ${b.y}`;
        const color = colors.snakes[k % colors.snakes.length]!;
        const ex = (dx / length) * 8;
        const ey = (dy / length) * 8;
        return (
          <g key={`s${head}`}>
            <path d={d} stroke={color} strokeWidth={26} strokeLinecap="round" fill="none" />
            <path
              d={d}
              stroke={colors.cell}
              strokeOpacity={0.45}
              strokeWidth={6}
              strokeDasharray="12 18"
              fill="none"
            />
            <circle cx={a.x} cy={a.y} r={22} fill={color} />
            {[-1, 1].map((side) => (
              <circle
                key={side}
                cx={a.x - ex + (py / wave) * 9 * side}
                cy={a.y - ey - (px / wave) * 9 * side}
                r={5}
                fill={colors.cell}
              />
            ))}
          </g>
        );
      })}
    </g>
  );
});

export function SnakesBoard({
  state,
  last,
  dark,
  animate,
  pace,
}: TurnBoardProps<SnakesState, never>) {
  const colors = gameBoardColors(dark);
  const strip = 110;
  const mover = last?.kind === 'roll' && last.die !== undefined ? last.seat : -1;
  const moverRef = useRef<SVGGElement | null>(null);
  const spot = (seat: number, square: number) => {
    if (square === 0) return { x: 100 + seat * 140, y: 1000 + strip / 2 };
    const sharing = state.positions.flatMap((p, s) => (p === square && !state.left[s] ? [s] : []));
    const c = center(square);
    if (sharing.length <= 1) return c;
    const k = sharing.indexOf(seat);
    return { x: c.x + (k % 2 === 0 ? -18 : 18), y: c.y + (k < 2 ? -16 : 16) };
  };
  const lastId = last?.id;
  useLayoutEffect(() => {
    const el = moverRef.current;
    if (!el || !animate || !last || mover < 0 || !last.before || typeof el.animate !== 'function')
      return;
    const before = last.before;
    const path = snakesPath(before.positions[mover]!, last.die!, before.settings);
    const points = [spot(mover, before.positions[mover]!), ...path.walk.map((s) => center(s))];
    // It ends where it rests (beside another piece on the square, say).
    const rest = spot(mover, state.positions[mover]!);
    if (path.jump) points.push(rest);
    else points[points.length - 1] = rest;
    const walked = path.walk.length;
    const total = walked * pace.hop + (path.jump ? pace.slide : 0);
    if (total <= 0 || points.length < 2) return;
    // One hop per square, rising in an arc like a Ludo piece, then a glide up the ladder or down
    // the snake (CHANGES 2026-12-03). Sampled, so the hop's arc and the steady walk can share one
    // transform.
    const frames: Keyframe[] = [];
    let at = 0;
    points.slice(1).forEach((p, k) => {
      const a = points[k]!;
      const hop = k < walked;
      const ms = hop ? pace.hop : pace.slide;
      const samples = hop ? 8 : 12;
      for (let i = k === 0 ? 0 : 1; i <= samples; i++) {
        const f = i / samples;
        const e = hop ? f : f < 0.5 ? 4 * f * f * f : 1 - (-2 * f + 2) ** 3 / 2;
        const up = hop ? 4 * f * (1 - f) : 0;
        const x = a.x + (p.x - a.x) * e;
        const y = a.y + (p.y - a.y) * e - 35 * up;
        frames.push({
          transform: `translate(${x}px, ${y}px) scale(${1 + 0.14 * up})`,
          offset: (at + ms * f) / total,
        });
      }
      at += ms;
    });
    const run = el.animate(frames, { duration: total, easing: 'linear' });
    return () => run.cancel();
    // A new step (its id) starts the walk.
  }, [lastId]);
  return (
    <svg
      viewBox={`0 0 1000 ${1000 + strip}`}
      className="w-full"
      role="group"
      aria-label="Snakes and Ladders board"
    >
      <clipPath id="pd-snakes-clip">
        <rect width={1000} height={1000} rx={BOARD_RADIUS} />
      </clipPath>
      <g clipPath="url(#pd-snakes-clip)">
        <SnakesBoardArt dark={dark} />
      </g>
      <text x={8} y={1000 + strip / 2 + 8} fontSize={24} fontWeight={700} fill={colors.label}>
        Start
      </text>
      {state.positions.map((square, seat) => {
        if (state.left[seat]) return null;
        const color = SNAKES_COLORS[seat] ?? 'red';
        const look = colors.players[color];
        const p = spot(seat, square);
        return (
          <g
            key={seat}
            ref={seat === mover ? moverRef : undefined}
            role="img"
            aria-label={`${SNAKES_COLOR_NAMES[seat]} on ${square === 0 ? 'the start' : `square ${square}`}`}
            style={{ transform: `translate(${p.x}px, ${p.y}px)` }}
          >
            <circle r={30} fill={look.fill} stroke={look.ring} strokeWidth={5} />
            <ShapeGlyph color={color} size={28} fill={look.on} />
          </g>
        );
      })}
    </svg>
  );
}

const BOARDS = {
  'tic-tac-toe': TicTacToeBoard,
  'connect-four': ConnectFourBoard,
  'dots-and-boxes': DotsBoard,
  'snakes-and-ladders': SnakesBoard,
  chess: ChessBoard,
  'last-card': LastCardBoard,
  'call-bridge': CallBridgeBoard,
  poker: PokerBoard,
  'twenty-nine': TwentyNineBoard,
} as unknown as Record<AnyTurnRules['id'], (props: TurnBoardProps) => JSX.Element>;

export function TurnBoard({ rules, ...props }: TurnBoardProps & { rules: AnyTurnRules }) {
  const Board = BOARDS[rules.id];
  return <Board {...props} />;
}
