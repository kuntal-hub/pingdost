// 29 (Phase 48, ADR 0055): the 32-card deck and the plain rules of a trick. Cards keep the
// 52-card numbers of Call Bridge and Poker (suit × 13 + rank, 0 = 2 … 12 = ace), so both apps
// draw them with the same card art; only the 7 up to the ace are in play. In 29 the jack is the
// highest card of its suit and the nine the next: J 9 A 10 K Q 8 7.
import { rankOf, suitOf } from '../call-bridge/rules';

/** 29's ranks from low to high, as 52-card ranks: 7, 8, Q, K, 10, A, 9, J. */
const ORDER = [5, 6, 10, 11, 8, 12, 7, 9];
/** Card points by place in `ORDER`: J 3, 9 2, A 1, 10 1, the rest 0 (28 in all). */
const VALUES = [0, 0, 0, 0, 1, 1, 2, 3];

/** The 32 cards in play, suit by suit (spades, hearts, diamonds, clubs), low to high. */
export const TN_DECK: readonly number[] = [0, 1, 2, 3].flatMap((suit) =>
  ORDER.map((rank) => suit * 13 + rank),
);
export const TN_MIN_BID = 16;
export const TN_MAX_BID = 28;
/** Card points in the deck. */
export const TN_TOTAL = 28;
/** 52-card ranks of the pair's cards. */
export const TN_KING_RANK = 11;
export const TN_QUEEN_RANK = 10;

/** A card's strength within its suit, 0 (the 7) to 7 (the jack). */
export const tnPower = (card: number) => ORDER.indexOf(rankOf(card));
export const tnPoints = (card: number) => VALUES[tnPower(card)] ?? 0;
export const isTnCard = (card: number) =>
  Number.isInteger(card) && card >= 0 && card < 52 && ORDER.includes(rankOf(card));
/** Partnerships: seats 0 and 2 against 1 and 3. */
export const tnTeam = (seat: number) => seat % 2;

export interface TnPlay {
  seat: number;
  card: number;
  /** The card's position in the dealt deck (−1 in simulations). */
  p: number;
}

/**
 * Who takes a full (or partial) trick: the highest trump once the trumps are shown (`trump`
 * −1 until then), else the highest card of the suit led. A trump played to the trick before it
 * was shown counts once it is.
 */
export function tnTrickWinner(trick: readonly TnPlay[], trump: number): number {
  let best = trick[0]!;
  for (const play of trick.slice(1)) {
    const a = suitOf(best.card);
    const b = suitOf(play.card);
    if (b === trump && a !== trump) best = play;
    else if (b === a && tnPower(play.card) > tnPower(best.card)) best = play;
  }
  return best.seat;
}

export const tnTrickPoints = (trick: readonly TnPlay[]) =>
  trick.reduce((sum, play) => sum + tnPoints(play.card), 0);

/** Whether a hand holds a card of the suit led (always true when leading). */
export function canFollow(hand: readonly number[], trick: readonly TnPlay[]): boolean {
  if (trick.length === 0) return true;
  const led = suitOf(trick[0]!.card);
  return hand.some((c) => suitOf(c) === led);
}

/** The cards a hand may play: the suit led if it has one, else any card. */
export function tnFollow(hand: readonly number[], trick: readonly TnPlay[]): number[] {
  if (trick.length === 0) return [...hand];
  const led = suitOf(trick[0]!.card);
  const follow = hand.filter((c) => suitOf(c) === led);
  return follow.length > 0 ? follow : [...hand];
}

/** Whether `card` would take the trick as it stands. */
export function tnBeats(card: number, trick: readonly TnPlay[], trump: number): boolean {
  if (trick.length === 0) return true;
  return tnTrickWinner([...trick, { seat: -1, card, p: -1 }], trump) === -1;
}

export const isPairCard = (card: number, trump: number) =>
  suitOf(card) === trump && (rankOf(card) === TN_KING_RANK || rankOf(card) === TN_QUEEN_RANK);

/** Whether a hand holds the king and queen of trumps. */
export function holdsPair(hand: readonly number[], trump: number): boolean {
  if (trump < 0) return false;
  return hand.includes(trump * 13 + TN_KING_RANK) && hand.includes(trump * 13 + TN_QUEEN_RANK);
}
