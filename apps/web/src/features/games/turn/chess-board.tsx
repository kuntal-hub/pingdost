// Chess in the browser (Phase 44; the 3D set and its motion, CHANGES 2026-12-02): the same wooden
// board and turned pieces as the phone, in one SVG; each piece is drawn once in <defs> and used.
//
// Playing: click one of your pieces and it lifts and shows its moves, then click a square; or drag
// it. The dragged piece follows the pointer without re-rendering React (it is moved through its
// element), the square under it is outlined, and a piece dropped where it can't go glides home.
// Tab reaches the movable pieces and, once one is picked, its squares. A promotion asks at the
// square, with a column of pieces.
//
// Motion through `pd-chess-*` classes (Calm and Off in styles.css): a move lifts the piece and
// glides it (a knight hops), a taken piece topples, castling slides the rook too, a pawn becomes
// its new piece as it lands, a king in check pulses, and a mated or resigning king falls over.
import {
  Fragment,
  memo,
  useEffect,
  useId,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type CSSProperties,
  type PointerEvent,
} from 'react';

import {
  BISHOP,
  CHESS_BOARD as B,
  CHESS_DARK_SQUARES,
  CHESS_GRAIN,
  chessBurstAt,
  chessMotion,
  chessPosition,
  chessSideOf,
  chessTakeAt,
  KING,
  KNIGHT,
  PAWN,
  PIECE_BOX,
  PIECE_EDGE_WIDTH,
  PIECE_FIT,
  PIECE_LINE_WIDTH,
  PIECE_NAMES,
  PIECE_SHADOW,
  PIECE_SHAPES,
  QUEEN,
  ROOK,
  squareName,
  type ChessMove,
  type ChessState,
  type PieceShape,
} from '@pingdost/games';
import { gameBoardColors, type ChessColors, type ChessPieceLook } from '@pingdost/ui-tokens';

import { playGameSound } from '../sounds';
import type { TurnBoardProps } from './boards';

type Ply = { from: number; to: number; promotion?: number };
const CELL = B.cell;
const PROMOTIONS = [QUEEN, ROOK, BISHOP, KNIGHT];
/** How far a dragged piece rises above the pointer, and how much larger it is. */
const DRAG_RISE = 70;
const DRAG_GROW = 0.25;
const FIT = `translate(${PIECE_FIT.left * CELL} ${PIECE_FIT.top * CELL}) scale(${PIECE_FIT.size})`;

/** An id prefix that is safe in `url(#…)`. */
function useSvgId(): string {
  return `pdc${useId().replace(/[^a-zA-Z0-9]/g, '')}`;
}

const sideOf = (piece: number) => (piece > 0 ? 'w' : 'b');

/** The gradients the pieces use (and the shadow), once per SVG. */
function SetDefs({ id, colors }: { id: string; colors: ChessColors }) {
  return (
    <>
      {(['w', 'b'] as const).map((side) => {
        const look = side === 'w' ? colors.white : colors.black;
        return (
          <Fragment key={side}>
            <linearGradient id={`${id}-t${side}`} x1="0" y1="0" x2="1" y2="0">
              <stop offset="0" stopColor={look.fill} />
              <stop offset="0.3" stopColor={look.light} />
              <stop offset="0.62" stopColor={look.fill} />
              <stop offset="1" stopColor={look.dark} />
            </linearGradient>
            <radialGradient id={`${id}-b${side}`} cx="0.38" cy="0.32" r="0.7">
              <stop offset="0" stopColor={look.light} />
              <stop offset="0.55" stopColor={look.fill} />
              <stop offset="1" stopColor={look.dark} />
            </radialGradient>
          </Fragment>
        );
      })}
      <radialGradient id={`${id}-shadow`}>
        <stop offset="0" stopColor={colors.shadow} />
        <stop offset="1" stopColor={colors.shadow} stopOpacity={0} />
      </radialGradient>
    </>
  );
}

function ShapePath({
  shape,
  look,
  fill,
}: {
  shape: PieceShape;
  look: ChessPieceLook;
  /** The gradient prefix for this side ("<id>-?w"). */
  fill: (kind: 't' | 'b') => string;
}) {
  switch (shape.kind) {
    case 'body':
    case 'ball':
      return (
        <path
          d={shape.d}
          fill={fill(shape.kind === 'body' ? 't' : 'b')}
          stroke={look.edge}
          strokeWidth={PIECE_EDGE_WIDTH}
          strokeLinejoin="round"
        />
      );
    case 'top':
    case 'hollow':
      return (
        <path
          d={shape.d}
          fill={shape.kind === 'top' ? look.top : look.dark}
          stroke={look.edge}
          strokeWidth={PIECE_EDGE_WIDTH * 0.7}
        />
      );
    case 'line':
      return (
        <path
          d={shape.d}
          fill="none"
          stroke={look.detail}
          strokeWidth={PIECE_LINE_WIDTH}
          strokeLinecap="round"
        />
      );
    case 'dot':
      return <path d={shape.d} fill={look.detail} />;
  }
}

/** One piece's shapes in its 100 × 100 box, using the gradients of `SetDefs` with this `id`. */
function PieceShapes({ piece, colors, id }: { piece: number; colors: ChessColors; id: string }) {
  const look = piece > 0 ? colors.white : colors.black;
  const side = sideOf(piece);
  return (
    <>
      {PIECE_SHAPES[Math.abs(piece)]!.map((shape, i) => (
        <ShapePath
          key={i}
          shape={shape}
          look={look}
          fill={(kind) => `url(#${id}-${kind}${side})`}
        />
      ))}
    </>
  );
}

/** A small piece icon for strips and buttons. */
export function ChessPieceIcon({
  piece,
  colors,
  size,
}: {
  piece: number;
  colors: ChessColors;
  size: number;
}) {
  const id = useSvgId();
  return (
    <svg aria-hidden width={size} height={size} viewBox={`0 0 ${PIECE_BOX} ${PIECE_BOX}`}>
      <defs>
        <SetDefs id={id} colors={colors} />
      </defs>
      <PieceShapes piece={piece} colors={colors} id={id} />
    </svg>
  );
}

/** A row of small pieces (the pieces a player has taken): like pieces overlap. */
export function ChessPieceRow({
  pieces,
  colors,
  size: largest,
  maxWidth = Infinity,
}: {
  pieces: readonly number[];
  colors: ChessColors;
  size: number;
  /** A long row draws its pieces smaller to stay within this. */
  maxWidth?: number;
}) {
  const id = useSvgId();
  let x = 0;
  const spots = pieces.map((piece, i) => {
    if (i > 0) x += piece === pieces[i - 1] ? 0.42 : 0.78;
    return { piece, x };
  });
  const size = Math.min(largest, maxWidth / (x + 1));
  return (
    <svg
      aria-hidden
      width={(x + 1) * size}
      height={size}
      viewBox={`0 0 ${(x + 1) * PIECE_BOX} ${PIECE_BOX}`}
    >
      <defs>
        <SetDefs id={id} colors={colors} />
      </defs>
      {spots.map((spot, i) => (
        <g key={i} transform={`translate(${spot.x * PIECE_BOX} 0)`}>
          <PieceShapes piece={spot.piece} colors={colors} id={id} />
        </g>
      ))}
    </svg>
  );
}

const ALL_PIECES = [1, 2, 3, 4, 5, 6].flatMap((type) => [type, -type]);

/** The wooden board: front edge, frame, bevel, squares with grain and lacquer, coordinates. */
const BoardSurface = memo(function BoardSurface({
  id,
  colors,
  whiteBottom,
}: {
  id: string;
  colors: ChessColors;
  whiteBottom: boolean;
}) {
  const files = whiteBottom ? 'abcdefgh' : 'hgfedcba';
  return (
    <g aria-hidden>
      <defs>
        <linearGradient id={`${id}-frame`} x1="0" y1="0" x2="0" y2="1">
          <stop offset="0" stopColor={colors.frameLight} />
          <stop offset="0.5" stopColor={colors.frame} />
          <stop offset="1" stopColor={colors.frameDark} />
        </linearGradient>
        <linearGradient id={`${id}-bevel`} x1="0" y1="0" x2="0" y2="1">
          <stop offset="0" stopColor="#FFFFFF" stopOpacity={0.35} />
          <stop offset="0.5" stopColor="#FFFFFF" stopOpacity={0} />
          <stop offset="1" stopColor="#000000" stopOpacity={0.35} />
        </linearGradient>
        <linearGradient id={`${id}-sheen`} x1="0" y1="0" x2="1" y2="1">
          <stop offset="0" stopColor={colors.sheen} />
          <stop offset="0.45" stopColor="#FFFFFF" stopOpacity={0} />
          <stop offset="1" stopColor="#000000" stopOpacity={0.12} />
        </linearGradient>
      </defs>
      <rect
        x={0}
        y={B.frame}
        width={B.width}
        height={B.height - B.frame}
        rx={B.radius}
        fill={colors.frameEdge}
      />
      <rect x={0} y={0} width={B.width} height={B.width} rx={B.radius} fill={`url(#${id}-frame)`} />
      <rect
        x={1.5}
        y={1.5}
        width={B.width - 3}
        height={B.width - 3}
        rx={B.radius - 1.5}
        fill="none"
        stroke={`url(#${id}-bevel)`}
        strokeWidth={3}
      />
      <rect
        x={B.frame - 5}
        y={B.frame - 5}
        width={810}
        height={810}
        rx={3}
        fill={colors.frameDark}
      />
      <g transform={`translate(${B.frame} ${B.frame})`}>
        <rect width={800} height={800} fill={colors.light} />
        <path d={CHESS_DARK_SQUARES} fill={colors.dark} />
        <path d={CHESS_GRAIN.light} fill="none" stroke={colors.grain} strokeWidth={1.6} />
        <path d={CHESS_GRAIN.dark} fill="none" stroke={colors.grain} strokeWidth={1.6} />
        <rect width={800} height={800} fill={`url(#${id}-sheen)`} />
        <rect
          x={-2}
          y={-2}
          width={804}
          height={804}
          fill="none"
          stroke={colors.inlay}
          strokeWidth={2}
        />
      </g>
      {Array.from({ length: 8 }, (_, i) => (
        <Fragment key={i}>
          <text
            x={B.frame / 2}
            y={B.frame + i * CELL + 50}
            fontSize={21}
            fontWeight={700}
            fill={colors.coord}
            textAnchor="middle"
            dominantBaseline="central"
          >
            {whiteBottom ? 8 - i : i + 1}
          </text>
          <text
            x={B.frame + i * CELL + 50}
            y={B.frame + 800 + B.frame / 2}
            fontSize={21}
            fontWeight={700}
            fill={colors.coord}
            textAnchor="middle"
            dominantBaseline="central"
          >
            {files[i]}
          </text>
        </Fragment>
      ))}
    </g>
  );
});

const cssVars = (vars: Record<string, string | number>) => vars as CSSProperties;

export function ChessBoard({
  state,
  you,
  legal,
  last,
  onMove,
  dark,
  animate,
  pace,
}: TurnBoardProps<ChessState, ChessMove>) {
  const colors = gameBoardColors(dark).chess;
  const id = useSvgId();
  const whiteBottom = you < 0 || chessSideOf(state, you) === 'white';
  const position = useMemo(() => chessPosition(state), [state.fen]);
  const plies = useMemo(() => legal.filter((m): m is Ply => !('acceptDraw' in m)), [legal]);
  const movable = useMemo(() => new Set(plies.map((m) => m.from)), [plies]);
  const [selected, setSelected] = useState<number | null>(null);
  const [promoting, setPromoting] = useState<{ from: number; to: number } | null>(null);
  const [dragFrom, setDragFrom] = useState<number | null>(null);
  const svg = useRef<SVGSVGElement | null>(null);
  const seenFen = useRef(state.fen);
  if (seenFen.current !== state.fen) {
    seenFen.current = state.fen;
    if (selected !== null) setSelected(null);
    if (promoting) setPromoting(null);
  }

  const colOf = (sq: number) => (whiteBottom ? sq & 7 : 7 - (sq & 7));
  const rowOf = (sq: number) => (whiteBottom ? 7 - (sq >> 3) : sq >> 3);
  const xy = (sq: number) => ({ x: colOf(sq) * CELL, y: rowOf(sq) * CELL });
  const squareAt = (x: number, y: number): number | null => {
    const col = Math.floor(x / CELL);
    const row = Math.floor(y / CELL);
    if (col < 0 || col > 7 || row < 0 || row > 7) return null;
    return whiteBottom ? (7 - row) * 8 + col : row * 8 + (7 - col);
  };
  /** The pointer in the squares' units (0–800 across the squares). */
  const toArea = (event: PointerEvent) => {
    const matrix = svg.current?.getScreenCTM();
    if (!matrix) return { x: -1, y: -1 };
    const point = new DOMPoint(event.clientX, event.clientY).matrixTransform(matrix.inverse());
    return { x: point.x - B.frame, y: point.y - B.frame };
  };

  // The move just made, as the board shows it. A move dropped by dragging only settles.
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
    const lands = !animate || placed ? 0 : motion.lands;
    const timers = [setTimeout(() => playGameSound(motion.taken ? 'take' : 'place'), lands)];
    const rook = motion.glides[1];
    if (rook && animate) {
      timers.push(setTimeout(() => playGameSound('place'), rook.delay + rook.ms));
    }
    if (motion.check && !flight.over) {
      timers.push(setTimeout(() => playGameSound('check'), lands + 90));
    }
    return () => timers.forEach(clearTimeout);
  }, [flight, animate]);

  const tryMove = (from: number, to: number, drop?: { dx: number; dy: number }): boolean => {
    const options = plies.filter((m) => m.from === from && m.to === to);
    if (options.length === 0) return false;
    if (options.some((m) => m.promotion)) setPromoting({ from, to });
    else {
      dropped.current = drop ? { from, to, ...drop, at: Date.now() } : null;
      onMove({ from, to });
    }
    setSelected(null);
    return true;
  };
  /** A click or a key on a square: move the picked piece there, or pick (or drop) a piece. */
  const pick = (sq: number) => {
    if (selected !== null && tryMove(selected, sq)) return;
    setSelected(movable.has(sq) && sq !== selected ? sq : null);
  };

  // ---- Pointer: down picks or marks a move, up commits; a drag carries the piece. ----
  const press = useRef<{ kind: 'move' | 'pick' | 'again' | 'none'; square: number }>({
    kind: 'none',
    square: -1,
  });
  const drag = useRef<{
    from: number;
    x: number;
    y: number;
    /** Where the pointer took the piece, relative to its square's centre. */
    offX: number;
    offY: number;
    moved: boolean;
    /** Released off a legal square: gliding home, no longer following the pointer. */
    going: boolean;
    lift: number;
    frame: number;
  } | null>(null);
  const dragPiece = useRef<SVGGElement | null>(null);
  const dragShadow = useRef<SVGGElement | null>(null);
  const dragTarget = useRef<SVGRectElement | null>(null);

  /** Puts the dragged piece, its shadow and the outlined square where the drag says. */
  const paintDrag = () => {
    const d = drag.current;
    if (!d) return;
    const up = d.lift;
    const x = d.x - d.offX * (1 - up);
    const y = d.y - d.offY * (1 - up);
    const s = 1 + DRAG_GROW * up;
    dragPiece.current?.setAttribute(
      'transform',
      `translate(${x - (CELL / 2) * s} ${y - DRAG_RISE * up - (CELL / 2) * s}) scale(${s})`,
    );
    dragShadow.current?.setAttribute('transform', `translate(${x - CELL / 2} ${y - CELL / 2})`);
    dragShadow.current?.setAttribute('opacity', String(1 - up * 0.4));
    const target = dragTarget.current;
    if (target) {
      const col = Math.floor(d.x / CELL);
      const row = Math.floor(d.y / CELL);
      const inside = d.moved && up > 0.5 && col >= 0 && col < 8 && row >= 0 && row < 8;
      target.setAttribute('x', String(Math.max(0, Math.min(7, col)) * CELL));
      target.setAttribute('y', String(Math.max(0, Math.min(7, row)) * CELL));
      target.setAttribute('opacity', inside ? '1' : '0');
    }
  };
  /** Eases the drag's lift (and, going home, its position) over `ms`, then calls `done`. */
  const tween = (to: { lift: number; x?: number; y?: number }, ms: number, done?: () => void) => {
    const d = drag.current;
    if (!d) return;
    cancelAnimationFrame(d.frame);
    const from = { lift: d.lift, x: d.x, y: d.y };
    if (!animate || ms <= 0) {
      d.lift = to.lift;
      d.x = to.x ?? d.x;
      d.y = to.y ?? d.y;
      paintDrag();
      done?.();
      return;
    }
    const start = performance.now();
    const step = (now: number) => {
      // A frame's time can be a little before `start`.
      const t = Math.min(1, Math.max(0, (now - start) / ms));
      const eased = 1 - Math.pow(1 - t, 3);
      d.lift = from.lift + (to.lift - from.lift) * eased;
      if (to.x !== undefined) d.x = from.x + (to.x - from.x) * eased;
      if (to.y !== undefined) d.y = from.y + (to.y - from.y) * eased;
      paintDrag();
      if (t < 1) d.frame = requestAnimationFrame(step);
      else done?.();
    };
    d.frame = requestAnimationFrame(step);
  };
  // The drag layer exists once React has drawn it: place it straight away.
  useLayoutEffect(paintDrag, [dragFrom]);
  useEffect(() => () => cancelAnimationFrame(drag.current?.frame ?? 0), []);

  const goHome = (from: number) => {
    const d = drag.current;
    if (!d) return;
    d.going = true;
    d.offX = 0;
    d.offY = 0;
    tween({ lift: 0, x: xy(from).x + CELL / 2, y: xy(from).y + CELL / 2 }, 240, () => {
      drag.current = null;
      setDragFrom(null);
      setSelected(null);
    });
  };

  const onPointerDown = (event: PointerEvent<SVGSVGElement>) => {
    if (event.button !== 0 || promoting) return;
    const { x, y } = toArea(event);
    const sq = squareAt(x, y) ?? -1;
    // A piece still gliding home from an earlier drag lands at once.
    if (drag.current) {
      cancelAnimationFrame(drag.current.frame);
      drag.current = null;
      setDragFrom(null);
    }
    if (
      sq >= 0 &&
      selected !== null &&
      sq !== selected &&
      plies.some((m) => m.from === selected && m.to === sq)
    ) {
      press.current = { kind: 'move', square: sq };
    } else if (sq >= 0 && movable.has(sq)) {
      press.current = { kind: sq === selected ? 'again' : 'pick', square: sq };
      if (sq !== selected) setSelected(sq);
    } else {
      press.current = { kind: 'none', square: sq };
    }
    try {
      event.currentTarget.setPointerCapture(event.pointerId);
    } catch {
      // The pointer is already gone (released before the handler ran): no capture needed.
    }
    if (sq >= 0 && movable.has(sq)) {
      const at = xy(sq);
      drag.current = {
        from: sq,
        x,
        y,
        offX: x - (at.x + CELL / 2),
        offY: y - (at.y + CELL / 2),
        moved: false,
        going: false,
        lift: 0,
        frame: 0,
      };
    }
  };
  const onPointerMove = (event: PointerEvent<SVGSVGElement>) => {
    const { x, y } = toArea(event);
    const d = drag.current;
    if (!d || d.going) {
      // Hover: a hand over anything that can be clicked.
      const sq = squareAt(x, y);
      const clickable =
        sq !== null &&
        (movable.has(sq) ||
          (selected !== null && plies.some((m) => m.from === selected && m.to === sq)));
      event.currentTarget.style.cursor = clickable ? 'pointer' : 'default';
      return;
    }
    d.x = x;
    d.y = y;
    if (!d.moved) {
      const at = xy(d.from);
      if (Math.hypot(x - (at.x + CELL / 2 + d.offX), y - (at.y + CELL / 2 + d.offY)) < 8) return;
      d.moved = true;
      setDragFrom(d.from);
      if (selected !== d.from) setSelected(d.from);
      tween({ lift: 1 }, 140);
      return;
    }
    paintDrag();
  };
  const onPointerUp = (event: PointerEvent<SVGSVGElement>) => {
    const d = drag.current;
    const { x, y } = toArea(event);
    if (!d || !d.moved) {
      if (d) drag.current = null;
      const { kind, square } = press.current;
      press.current = { kind: 'none', square: -1 };
      if (kind === 'move' && selected !== null) tryMove(selected, square);
      else if (kind === 'again' || kind === 'none') setSelected(null);
      return;
    }
    press.current = { kind: 'none', square: -1 };
    const end = squareAt(x, y);
    if (end !== null && end !== d.from) {
      const at = xy(end);
      if (tryMove(d.from, end, { dx: x - (at.x + CELL / 2), dy: y - (at.y + CELL / 2) })) {
        cancelAnimationFrame(d.frame);
        drag.current = null;
        setDragFrom(null);
        return;
      }
    }
    goHome(d.from);
  };
  const onPointerCancel = () => {
    const d = drag.current;
    press.current = { kind: 'none', square: -1 };
    if (d?.moved) goHome(d.from);
    else drag.current = null;
  };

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
  const fallenSquare =
    state.end === 'checkmate'
      ? kingOf(sideToMove)
      : state.end === 'resigned'
        ? kingOf(chessSideOf(state, Math.max(0, state.left.indexOf(true))) === 'white' ? 1 : -1)
        : -1;
  const fallDelay =
    animate && last && last.state.fen === state.fen && last.state.ranks
      ? last.kind === 'leave'
        ? 150
        : flight
          ? flight.motion.lands + 250
          : null
      : null;

  const flying = animate && flight ? flight : null;
  const landing = new Set(flying?.motion.glides.map((g) => g.to) ?? []);
  const order: number[] = [];
  for (let row = 0; row < 8; row++) {
    for (let col = 0; col < 8; col++)
      order.push(whiteBottom ? (7 - row) * 8 + col : row * 8 + (7 - col));
  }
  const still = order.filter(
    (sq) => position.pieceAt(sq) !== 0 && sq !== dragFrom && !landing.has(sq),
  );
  const lastMove = state.lastMove;
  const taken = flying?.motion.taken ?? null;
  const use = (piece: number) => <use href={`#${id}-p${piece}`} />;
  const shadow = (
    <ellipse
      cx={PIECE_SHADOW.cx}
      cy={PIECE_SHADOW.cy}
      rx={PIECE_SHADOW.rx}
      ry={PIECE_SHADOW.ry}
      fill={`url(#${id}-shadow)`}
    />
  );

  return (
    <div className="relative">
      <svg
        ref={svg}
        viewBox={`0 0 ${B.width} ${B.height}`}
        className="w-full touch-none select-none drop-shadow-[0_10px_14px_rgba(0,0,0,0.35)]"
        role="group"
        aria-label={`Chess board, ${whiteBottom ? 'White' : 'Black'} at the bottom`}
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={onPointerUp}
        onPointerCancel={onPointerCancel}
      >
        <defs>
          <SetDefs id={id} colors={colors} />
          <radialGradient id={`${id}-check`}>
            <stop offset="0" stopColor={colors.check} />
            <stop offset="0.55" stopColor={colors.check} stopOpacity={0.55} />
            <stop offset="1" stopColor={colors.check} stopOpacity={0} />
          </radialGradient>
          {ALL_PIECES.map((piece) => (
            <g key={piece} id={`${id}-p${piece}`}>
              <PieceShapes piece={piece} colors={colors} id={id} />
            </g>
          ))}
        </defs>
        <BoardSurface id={id} colors={colors} whiteBottom={whiteBottom} />
        <g transform={`translate(${B.frame} ${B.frame})`}>
          {lastMove &&
            [lastMove.from, lastMove.to].map((sq) => (
              <rect
                key={`l${sq}`}
                x={xy(sq).x}
                y={xy(sq).y}
                width={CELL}
                height={CELL}
                fill={colors.lastMove}
                aria-hidden
              />
            ))}
          {focus !== null && (
            <rect
              x={xy(focus).x}
              y={xy(focus).y}
              width={CELL}
              height={CELL}
              fill={colors.selected}
              aria-hidden
            />
          )}
          {checkSquare >= 0 && (
            <circle
              key={`c${flight?.id ?? 0}`}
              cx={xy(checkSquare).x + 50}
              cy={xy(checkSquare).y + 50}
              r={60}
              fill={`url(#${id}-check)`}
              className={flying ? 'pd-chess-check' : undefined}
              style={flying ? cssVars({ '--pd-delay': `${flying.motion.lands}ms` }) : undefined}
              aria-hidden
            />
          )}
          <g aria-hidden>
            {still.map((sq) => (
              <g key={`s${sq}`} transform={`translate(${xy(sq).x} ${xy(sq).y}) ${FIT}`}>
                {shadow}
              </g>
            ))}
          </g>
          {[...targets].map(([sq, takes]) => (
            <circle
              key={`h${focus}-${sq}`}
              cx={xy(sq).x + 50}
              cy={xy(sq).y + 50}
              r={takes ? 46 : 15}
              fill={takes ? 'none' : colors.hint}
              stroke={takes ? colors.hint : undefined}
              strokeWidth={takes ? 8 : undefined}
              className={animate ? 'pd-chess-hint' : undefined}
              aria-hidden
            />
          ))}
          {still.map((sq) => {
            const fallen = sq === fallenSquare;
            const dir = colOf(sq) === 7 ? -1 : 1;
            return (
              <g key={`p${sq}`} transform={`translate(${xy(sq).x} ${xy(sq).y})`} aria-hidden>
                <g
                  className={
                    fallen
                      ? fallDelay !== null
                        ? 'pd-chess-fall'
                        : 'pd-chess-fallen'
                      : sq === selected && dragFrom === null
                        ? 'pd-chess-up'
                        : 'pd-chess-rest'
                  }
                  style={
                    fallen
                      ? cssVars({
                          '--pd-fall': `${dir * 84}deg`,
                          '--pd-origin': dir > 0 ? '80% 92%' : '20% 92%',
                          '--pd-delay': `${fallDelay ?? 0}ms`,
                        })
                      : undefined
                  }
                >
                  <g transform={FIT}>{use(position.pieceAt(sq))}</g>
                </g>
              </g>
            );
          })}
          {flying && taken && (
            <g transform={`translate(${xy(taken.square).x} ${xy(taken.square).y})`} aria-hidden>
              <g
                className="pd-chess-taken"
                style={cssVars({
                  '--pd-delay': `${flying.placed ? 0 : chessTakeAt(flying.motion)}ms`,
                })}
              >
                <g transform={FIT}>{use(taken.piece)}</g>
              </g>
            </g>
          )}
          {flying?.motion.glides.map((glide, i) => {
            const at = xy(glide.to);
            const from = xy(glide.from);
            const promotion = i === 0 ? flying.motion.promotion : null;
            const placed = i === 0 ? flying.placed : null;
            const art =
              promotion === null ? (
                use(glide.piece)
              ) : (
                <>
                  <g className="pd-chess-promote-out">{use(glide.piece)}</g>
                  <g className="pd-chess-promote-in">{use(promotion)}</g>
                </>
              );
            const timing = {
              '--pd-ms': `${glide.ms}ms`,
              '--pd-delay': `${glide.delay}ms`,
              '--pd-hops': String(glide.hops),
            };
            return (
              <g key={`f${flying.id}-${i}`} transform={`translate(${at.x} ${at.y})`} aria-hidden>
                {placed ? (
                  <>
                    <g transform={FIT}>{shadow}</g>
                    <g
                      className="pd-chess-set"
                      style={cssVars({
                        '--pd-dx': `${placed.dx}px`,
                        '--pd-dy': `${placed.dy - DRAG_RISE}px`,
                        ...timing,
                      })}
                    >
                      <g transform={FIT}>{art}</g>
                    </g>
                  </>
                ) : (
                  <g
                    className="pd-chess-glide"
                    style={cssVars({
                      '--pd-dx': `${from.x - at.x}px`,
                      '--pd-dy': `${from.y - at.y}px`,
                      ...timing,
                    })}
                  >
                    <g transform={FIT}>
                      <g
                        className={glide.hop ? 'pd-chess-shade-hop' : 'pd-chess-shade'}
                        style={cssVars(timing)}
                      >
                        {shadow}
                      </g>
                    </g>
                    <g
                      className={glide.hop ? 'pd-chess-hop' : 'pd-chess-lift'}
                      style={cssVars(timing)}
                    >
                      <g transform={FIT}>{art}</g>
                    </g>
                  </g>
                )}
              </g>
            );
          })}
          {flying && (taken || flying.motion.promotion !== null) && (
            <circle
              key={`b${flying.id}`}
              cx={xy(flying.motion.glides[0]!.to).x + 50}
              cy={xy(flying.motion.glides[0]!.to).y + 50}
              r={45}
              fill="none"
              stroke={colors.burst}
              strokeWidth={6}
              className="pd-chess-burst"
              style={cssVars({
                '--pd-delay': `${flying.placed ? 0 : chessBurstAt(flying.motion)}ms`,
              })}
              aria-hidden
            />
          )}
          {dragFrom !== null && (
            <g pointerEvents="none" aria-hidden>
              <rect
                ref={dragTarget}
                width={CELL}
                height={CELL}
                fill="none"
                stroke={colors.target}
                strokeWidth={6}
                opacity={0}
              />
              <g ref={dragShadow}>
                <g transform={FIT}>{shadow}</g>
              </g>
              <g ref={dragPiece}>
                <g transform={FIT}>{use(position.pieceAt(dragFrom))}</g>
              </g>
            </g>
          )}
          {Array.from({ length: 64 }, (_, sq) => {
            const isTarget = targets.has(sq);
            if (!movable.has(sq) && !isTarget) return null;
            const value = position.pieceAt(sq);
            const label = `${squareName(sq)}${value ? `, ${value > 0 ? 'white' : 'black'} ${PIECE_NAMES[Math.abs(value)]}` : ''}`;
            return (
              <rect
                key={`k${sq}`}
                x={xy(sq).x}
                y={xy(sq).y}
                width={CELL}
                height={CELL}
                fill="transparent"
                role="button"
                tabIndex={0}
                aria-label={isTarget ? `Move to ${label}` : `${label}. Pick it up`}
                className="pd-chess-focus"
                onKeyDown={(event) => {
                  if (event.key === 'Enter' || event.key === ' ') {
                    event.preventDefault();
                    pick(sq);
                  }
                }}
              />
            );
          })}
        </g>
      </svg>
      {promoting && (
        <div
          className="absolute"
          style={{
            left: `${(B.frame / B.width) * 100}%`,
            top: `${(B.frame / B.height) * 100}%`,
            width: `${(800 / B.width) * 100}%`,
            height: `${(800 / B.height) * 100}%`,
          }}
        >
          <button
            type="button"
            aria-label="Cancel the promotion"
            onClick={() => setPromoting(null)}
            className="absolute inset-0 cursor-pointer bg-black/50"
          />
          <div role="dialog" aria-label="Promote the pawn">
            {PROMOTIONS.map((type, i) => {
              const at = xy(promoting.to);
              const down = rowOf(promoting.to) < 4;
              return (
                <button
                  key={type}
                  type="button"
                  aria-label={`Promote to a ${PIECE_NAMES[type]}`}
                  onClick={() => {
                    onMove({ ...promoting, promotion: type });
                    setPromoting(null);
                  }}
                  className="pd-pop pd-press absolute flex cursor-pointer items-center justify-center rounded-[20%] border-2 shadow-lg"
                  style={{
                    left: `${(at.x / 800) * 100 + 0.5}%`,
                    top: `${((at.y + (down ? i : -i) * CELL) / 800) * 100 + 0.5}%`,
                    width: '11.5%',
                    height: '11.5%',
                    backgroundColor: colors.light,
                    borderColor: colors.burst,
                    animationDelay: `${i * 35}ms`,
                  }}
                >
                  <ChessPieceIcon
                    piece={(position.side === 1 ? 1 : -1) * type}
                    colors={colors}
                    size={64}
                  />
                </button>
              );
            })}
          </div>
        </div>
      )}
    </div>
  );
}
