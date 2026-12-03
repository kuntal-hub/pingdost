// How a chess piece travels (CHANGES 2026-12-03): it bounces across the board like a Ludo piece,
// one hop per square it crosses, and a knight makes one high jump. Long moves hop quicker, so no
// move takes much longer than a four-square one. Used by both apps' boards and by the turn timing
// (`CHESS.stepMs`), so a reply never starts while a piece is still in the air.
import { KING, KNIGHT } from './position';

/** The rook starts its slide this far into the king's (castling). */
export const CASTLE_ROOK_DELAY = 0.35;

/** One square's hop, from the pace's `hop` (Ludo's walk): a little quicker for chess. */
const HOP_SHARE = 0.85;
/** Hops beyond this many share its time, each down to `FASTEST_HOP` of a hop. */
const LONGEST_HOPS = 4;
const FASTEST_HOP = 0.6;
/** A knight's jump, in hops. */
const KNIGHT_JUMP = 2.2;

/** How many hops a piece makes: one per square it crosses (a knight: one jump). */
export function chessHops(from: number, to: number, knight: boolean): number {
  if (knight) return 1;
  return Math.max(1, Math.abs((from & 7) - (to & 7)), Math.abs((from >> 3) - (to >> 3)));
}

/** How long a piece takes from one square to another, at the pace's `hop` (0: no motion). */
export function chessGlideMs(from: number, to: number, knight: boolean, hop: number): number {
  if (hop <= 0) return 0;
  const one = hop * HOP_SHARE;
  if (knight) return Math.round(one * KNIGHT_JUMP);
  const hops = chessHops(from, to, false);
  const each = Math.max(one * FASTEST_HOP, Math.min(one, (one * LONGEST_HOPS) / hops));
  return Math.round(hops * each);
}

/** When the last piece of a move lands: the mover, or the castling rook that follows it. */
export function chessMoveMs(piece: number, from: number, to: number, hop: number): number {
  const type = Math.abs(piece);
  const ms = chessGlideMs(from, to, type === KNIGHT, hop);
  if (type !== KING || Math.abs((to & 7) - (from & 7)) !== 2) return ms;
  const rank = from & ~7;
  const kingSide = (to & 7) > (from & 7);
  const rook = chessGlideMs(rank + (kingSide ? 7 : 0), rank + (kingSide ? 5 : 3), false, hop);
  return Math.max(ms, Math.round(ms * CASTLE_ROOK_DELAY) + rook);
}
