// English UI text for 29 (Phase 48), and what the table shows after each step, shared by the
// phone and the web.
import { tnTeam, tnTrickPoints, tnTrickWinner, type TnPlay } from './cards';
import type { TnMove, TnRound, TnState } from './rules';
import type { TurnLast } from '../core/turn-controller';

/** What the table shows after the latest step (both apps animate from it). */
export interface TnMoment {
  /** The cards in the middle: the trick under way, or the one just completed. */
  trick: TnPlay[];
  /** A full trick's winner (null until it is full). */
  winner: number | null;
  /** The latest card completed the trick: it goes to its winner. */
  closing: boolean;
  trickPoints: number;
  /** 1: the first four cards each were just dealt; 2: the other four. */
  dealt: 0 | 1 | 2;
  /** The trumps were just shown. */
  shown: boolean;
  /** A pair was just shown. */
  pair: boolean;
  /** The round that just ended. */
  roundOver: TnRound | null;
}

export function tnMoment(state: TnState, last: TurnLast<TnState, TnMove> | null): TnMoment {
  const lastPlay = last?.move && 'play' in last.move ? last.move : null;
  const closing =
    !!last && !!lastPlay && last.before.phase === 'play' && last.before.trick.length === 3;
  const trick: TnPlay[] =
    state.trick.length > 0
      ? state.trick
      : closing
        ? [...last.before.trick, { seat: last.seat, card: lastPlay.card, p: lastPlay.play }]
        : [];
  // A closing card never shows the trumps, so the trick counts them as they were before it.
  const live = closing ? last.before : state;
  const winner = trick.length === 4 ? tnTrickWinner(trick, live.shown ? live.trump : -1) : null;
  const sameRound = !!last && last.state.round === last.before.round;
  let dealt: 0 | 1 | 2 = 0;
  if (!last && state.turns === 0 && state.phase === 'bid') dealt = 1;
  else if (last && last.state.phase === 'bid' && last.state.round === state.round) {
    if (last.before.phase === 'deal' || !sameRound) dealt = 1;
  } else if (
    last &&
    last.state.phase === 'double' &&
    (last.before.phase === 'trump' || last.before.phase === 'more')
  ) {
    dealt = 2;
  }
  return {
    trick,
    winner,
    closing,
    trickPoints: tnTrickPoints(trick),
    dealt,
    shown: sameRound && !last.before.shown && last.state.shown,
    pair: sameRound && last.before.pair < 0 && last.state.pair >= 0,
    roundOver:
      last && last.state.history.length > last.before.history.length
        ? last.state.history[last.state.history.length - 1]!
        : null,
  };
}

export const TN_SUIT_NAMES = ['spades', 'hearts', 'diamonds', 'clubs'];

export const tnSigned = (v: number) => (v > 0 ? `+${v}` : v < 0 ? `−${-v}` : '0');

/** "Your side" / "Their side" from a player's seat; the compass pairs for a watcher. */
export function tnSideName(team: number, you: number): string {
  if (you < 0) return team === 0 ? 'North–South' : 'East–West';
  return team === tnTeam(you) ? 'Your side' : 'Their side';
}

/** The bid with what doubling did to it: "20", "20 ×2". */
export function tnBidText(state: Pick<TnState, 'target' | 'doubled'>): string {
  return `${state.target}${state.doubled > 1 ? ` ×${state.doubled}` : ''}`;
}

/** A seat's line on its name plate: its bid in the auction, the bid it won, or "Partner". */
export function tnSeatLine(state: TnState, seat: number, you: number): string {
  if (state.left[seat]) return 'Left';
  const partner = you >= 0 && seat !== you && tnTeam(seat) === tnTeam(you) ? 'Partner' : '';
  const pair = state.pair === seat ? ' · Pair' : '';
  if (state.phase === 'bid') {
    const bid = state.bids[seat]!;
    return bid > 0 ? `Bid ${bid}` : bid < 0 ? 'Pass' : partner;
  }
  if (seat === state.bidder && state.phase !== 'deal' && state.phase !== 'done') {
    return `Bid ${tnBidText(state)}${pair}`;
  }
  return `${partner}${partner ? pair : pair.replace(' · ', '')}`;
}

/** A round's result in one line, from a player's side. */
export function tnRoundLine(round: TnRound, you: number, name: (seat: number) => string): string {
  const side = tnSideName(tnTeam(round.bidder), you);
  if (round.revoked >= 0) {
    return `${name(round.revoked)} broke a rule: ${side} ${tnSigned(round.result)}`;
  }
  if (round.result === 0) return 'The trumps were never shown: the round doesn’t count';
  const took = round.points[tnTeam(round.bidder)]!;
  return `${name(round.bidder)} bid ${tnBidText(round)} and took ${took}: ${side} ${tnSigned(round.result)}`;
}
