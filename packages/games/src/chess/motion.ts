// What the chess boards animate for a move (CHANGES 2026-12-02), worked out once for both apps:
// which pieces move (the mover, and the rook when castling) and how many hops each makes (one per
// square; a knight jumps once, high), what is taken and where (en passant takes beside the target),
// a pawn that promotes as it lands, and whether the move gives check. Also the pieces each side has
// taken, for the players' strip.
import { CASTLE_ROOK_DELAY, chessGlideMs, chessHops } from './glide';
import { BISHOP, KING, KNIGHT, PAWN, QUEEN, ROOK } from './position';
import { chessPosition, type ChessState } from './rules';

export { CASTLE_ROOK_DELAY, chessGlideMs, chessHops, chessMoveMs } from './glide';

export interface ChessGlide {
  piece: number;
  from: number;
  to: number;
  /** A knight jumps over the board in one high hop instead of bouncing along it. */
  hop: boolean;
  /** Bounces on the way: one per square crossed (a knight's jump is one). */
  hops: number;
  delay: number;
  ms: number;
}

export interface ChessMotion {
  /** The pieces that move: the mover first, then a castling rook. */
  glides: ChessGlide[];
  /** A piece taken, and the square it stood on (beside the target for en passant). */
  taken: { piece: number; square: number } | null;
  /** The mover lands as this piece (a promotion). */
  promotion: number | null;
  castle: boolean;
  /** The move gives check (or mate). */
  check: boolean;
  /** When the mover lands (ms). */
  lands: number;
}

/**
 * What changed from `before` to `after` (null if no piece moved, e.g. a draw accepted), timed at
 * the pace's `hop`.
 */
export function chessMotion(
  before: Pick<ChessState, 'fen'>,
  after: Pick<ChessState, 'fen' | 'lastMove'>,
  hop: number,
): ChessMotion | null {
  const move = after.lastMove;
  if (!move || before.fen === after.fen) return null;
  const was = chessPosition(before);
  const piece = was.pieceAt(move.from);
  if (piece === 0) return null;
  const type = Math.abs(piece);
  const knight = type === KNIGHT;
  const ms = chessGlideMs(move.from, move.to, knight, hop);
  const glides: ChessGlide[] = [
    {
      piece,
      from: move.from,
      to: move.to,
      hop: knight,
      hops: chessHops(move.from, move.to, knight),
      delay: 0,
      ms,
    },
  ];
  const castle = type === KING && Math.abs((move.to & 7) - (move.from & 7)) === 2;
  if (castle) {
    const rank = move.from & ~7;
    const kingSide = (move.to & 7) > (move.from & 7);
    const from = rank + (kingSide ? 7 : 0);
    const to = rank + (kingSide ? 5 : 3);
    glides.push({
      piece: was.pieceAt(from),
      from,
      to,
      hop: false,
      hops: chessHops(from, to, false),
      delay: Math.round(ms * CASTLE_ROOK_DELAY),
      ms: chessGlideMs(from, to, false, hop),
    });
  }
  let taken: ChessMotion['taken'] = null;
  const target = was.pieceAt(move.to);
  if (target !== 0) taken = { piece: target, square: move.to };
  else if (type === PAWN && (move.from & 7) !== (move.to & 7)) {
    const square = (move.from & ~7) | (move.to & 7);
    taken = { piece: was.pieceAt(square), square };
  }
  const now = chessPosition(after);
  const landed = now.pieceAt(move.to);
  return {
    glides,
    taken,
    promotion: type === PAWN && Math.abs(landed) !== PAWN ? landed : null,
    castle,
    check: now.inCheck(),
    lands: ms,
  };
}

/** When a taken piece starts to topple: as the mover comes down on it in its last hop. */
export function chessTakeAt(motion: ChessMotion): number {
  const mover = motion.glides[0]!;
  return Math.max(0, Math.round(motion.lands - (0.35 * mover.ms) / Math.max(1, mover.hops)));
}

/** When a ring spreads from the target (a piece taken, a pawn promoted): as the mover lands. */
export function chessBurstAt(motion: ChessMotion): number {
  const mover = motion.glides[0]!;
  return Math.max(0, Math.round(motion.lands - (0.1 * mover.ms) / Math.max(1, mover.hops)));
}

const VALUE: Record<number, number> = {
  [PAWN]: 1,
  [KNIGHT]: 3,
  [BISHOP]: 3,
  [ROOK]: 5,
  [QUEEN]: 9,
};
const START: Record<number, number> = {
  [PAWN]: 8,
  [KNIGHT]: 2,
  [BISHOP]: 2,
  [ROOK]: 2,
  [QUEEN]: 1,
};
const TYPES = [PAWN, KNIGHT, BISHOP, ROOK, QUEEN];

export interface ChessTaken {
  /** The black pieces White has taken (types, pawns first), and the white ones Black has. */
  white: number[];
  black: number[];
  /** White's lead in material, in pawns (negative when Black is ahead). */
  lead: number;
}

/**
 * The pieces each side has taken, from the position alone. A piece beyond the starting set stands
 * for the pawn that promoted to it: a side with seven pawns and two queens has lost nothing.
 */
export function chessTaken(state: Pick<ChessState, 'fen'>): ChessTaken {
  const position = chessPosition(state);
  const counts = { 1: new Map<number, number>(), [-1]: new Map<number, number>() } as Record<
    1 | -1,
    Map<number, number>
  >;
  for (let sq = 0; sq < 64; sq++) {
    const value = position.pieceAt(sq);
    if (value === 0 || Math.abs(value) === KING) continue;
    const side = value > 0 ? 1 : -1;
    counts[side].set(Math.abs(value), (counts[side].get(Math.abs(value)) ?? 0) + 1);
  }
  const material = (side: 1 | -1) =>
    TYPES.reduce((sum, type) => sum + (counts[side].get(type) ?? 0) * VALUE[type]!, 0);
  const lost = (side: 1 | -1): number[] => {
    const have = (type: number) => counts[side].get(type) ?? 0;
    const promoted = TYPES.slice(1).reduce(
      (sum, type) => sum + Math.max(0, have(type) - START[type]!),
      0,
    );
    const out: number[] = [];
    for (const type of TYPES) {
      const missing =
        type === PAWN
          ? Math.max(0, START[PAWN]! - have(PAWN) - promoted)
          : Math.max(0, START[type]! - have(type));
      for (let i = 0; i < missing; i++) out.push(type);
    }
    return out;
  };
  return { white: lost(-1), black: lost(1), lead: material(1) - material(-1) };
}
