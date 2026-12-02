// 29's computer players (Phase 48, ADR 0055). They look only at what their seat may know: their
// own cards, every card played, a pair once shown, and the trumps once shown (or when they hid
// them). Medium plays by rules of thumb. Bids, the trump suit and doubles come from play-outs:
// sample deals of the unseen cards played to the end with the Medium player in every seat. Hard
// picks each card the same way.
import {
  TN_DECK,
  TN_MAX_BID,
  TN_MIN_BID,
  tnBeats,
  tnPoints,
  tnPower,
  tnTeam,
  tnTrickPoints,
  tnTrickWinner,
  type TnPlay,
} from './cards';
import type { TnMove, TnState } from './rules';
import { suitOf } from '../call-bridge/rules';
import type { Random } from '../core/random';
import type { BotLevel } from '../core/types';

/** What one seat knows when it picks a card. */
export interface TnView {
  seat: number;
  hand: readonly number[];
  /** The trumps as this seat knows them (−1: hidden from it). */
  trump: number;
  shown: boolean;
  bidder: number;
  trick: readonly TnPlay[];
  /** This seat asked for the trumps and must play one if it can. */
  mustTrump: boolean;
  /** Cards this seat hasn't seen played and doesn't hold. */
  out: readonly number[];
}

/** Bids: how far a hand's play-out average may go (Medium, Hard). */
const BID_MARGIN = { medium: -0.5, hard: 0 };
/** How often a double (or redouble) must come off in the play-outs. */
const DOUBLE_RATE = 0.68;
const REDOUBLE_RATE = 0.75;

const minBy = <T>(items: readonly T[], key: (item: T) => number): T =>
  items.reduce((a, b) => (key(b) < key(a) ? b : a));

/** The card to give up: no points, low, and not a trump the seat knows of. */
const cost = (card: number, trump: number) =>
  (suitOf(card) === trump ? 100 : 0) + tnPoints(card) * 10 + tnPower(card);
const cheapest = (cards: readonly number[], trump: number) => minBy(cards, (c) => cost(c, trump));
/** The weakest card that still does the job. */
const lowest = (cards: readonly number[]) => minBy(cards, (c) => tnPower(c) * 10 + tnPoints(c));
/** Points for a trick the partnership is taking: the richest card, keeping trumps. */
const richest = (cards: readonly number[], trump: number) =>
  minBy(cards, (c) => (suitOf(c) === trump ? 100 : 0) - tnPoints(c) * 10 + tnPower(c));

/** Nobody else can hold a higher card of its suit. */
const isBoss = (card: number, out: readonly number[]) =>
  !out.some((c) => suitOf(c) === suitOf(card) && tnPower(c) > tnPower(card));

/** The partnership's card now winning the trick should hold it to the end. */
function safeWinner(v: TnView, winner: number): boolean {
  const card = v.trick.find((p) => p.seat === winner)!.card;
  if (!isBoss(card, v.out)) return false;
  if (!v.shown || suitOf(card) === v.trump) return true;
  return !v.out.some((c) => suitOf(c) === v.trump);
}

function lead(v: TnView): number {
  const { hand, trump } = v;
  // The bidder's side draws trumps with a sure one once they are shown.
  if (v.shown && tnTeam(v.seat) === tnTeam(v.bidder) && v.out.some((c) => suitOf(c) === trump)) {
    const top = hand.filter((c) => suitOf(c) === trump && isBoss(c, v.out));
    if (top.length > 0) return top[0]!;
  }
  const plain = hand.filter((c) => suitOf(c) !== trump);
  const bosses = plain.filter((c) => isBoss(c, v.out));
  if (bosses.length > 0) return minBy(bosses, (c) => -tnPoints(c) * 10 - tnPower(c));
  return cheapest(plain.length > 0 ? plain : hand, trump);
}

/** The Medium player's choice: a card, or asking for the trumps. */
export function mediumChoice(v: TnView): number | 'ask' {
  const { hand, trick, seat, trump } = v;
  const live = v.shown ? trump : -1;
  if (v.mustTrump) {
    const trumps = hand.filter((c) => suitOf(c) === trump);
    if (trumps.length === 0) return cheapest(hand, trump);
    const winners = trumps.filter((c) => tnBeats(c, trick, trump));
    return winners.length > 0 ? lowest(winners) : cheapest(trumps, -1);
  }
  if (trick.length === 0) return lead(v);
  const led = suitOf(trick[0]!.card);
  const follow = hand.filter((c) => suitOf(c) === led);
  const winning = tnTrickWinner(trick, live);
  const ours = tnTeam(winning) === tnTeam(seat);
  const last = trick.length === 3;
  const points = tnTrickPoints(trick);
  if (follow.length > 0) {
    if (ours) {
      return last || safeWinner(v, winning) ? richest(follow, trump) : cheapest(follow, trump);
    }
    const winners = follow.filter((c) => tnBeats(c, trick, live));
    if (winners.length > 0) {
      if (last) return lowest(winners);
      const sure = winners.filter((c) => isBoss(c, v.out));
      if (sure.length > 0 && (!v.shown || led === trump)) return lowest(sure);
    }
    return cheapest(follow, trump);
  }
  // Out of the suit led.
  if (v.shown) {
    const trumps = hand.filter((c) => suitOf(c) === trump);
    const plain = hand.filter((c) => suitOf(c) !== trump);
    if (!ours && trumps.length > 0 && (points > 0 || !last)) {
      const winners = trumps.filter((c) => tnBeats(c, trick, trump));
      if (winners.length > 0) return lowest(winners);
    }
    const rest = plain.length > 0 ? plain : hand;
    return ours && (last || safeWinner(v, winning)) ? richest(rest, trump) : cheapest(rest, trump);
  }
  if (trump >= 0) {
    // The bidder, trumps still hidden: show them to take a trick worth having.
    const trumps = hand.filter((c) => suitOf(c) === trump);
    if (!ours && trumps.length > 0 && points >= 2) return 'ask';
    return cheapest(hand, trump);
  }
  const partnerBid = tnTeam(v.bidder) === tnTeam(seat);
  if (!ours && points >= (partnerBid ? 1 : 2)) return 'ask';
  return cheapest(hand, -1);
}

// Play-outs

interface Sim {
  hands: number[][];
  trump: number;
  shown: boolean;
  bidder: number;
  trick: TnPlay[];
  current: number;
  points: number[];
  played: Set<number>;
  mustTrump: number;
}

function simView(sim: Sim, seat: number): TnView {
  const hand = sim.hands[seat]!;
  return {
    seat,
    hand,
    trump: sim.shown || seat === sim.bidder ? sim.trump : -1,
    shown: sim.shown,
    bidder: sim.bidder,
    trick: sim.trick,
    mustTrump: sim.mustTrump === seat,
    out: TN_DECK.filter((c) => !sim.played.has(c) && !hand.includes(c)),
  };
}

function simApply(sim: Sim, choice: number | 'ask'): void {
  const seat = sim.current;
  if (choice === 'ask') {
    sim.shown = true;
    sim.mustTrump = seat;
    return;
  }
  sim.hands[seat] = sim.hands[seat]!.filter((c) => c !== choice);
  sim.played.add(choice);
  sim.trick.push({ seat, card: choice, p: -1 });
  if (sim.mustTrump === seat) sim.mustTrump = -1;
  if (sim.trick.length < 4) {
    sim.current = (seat + 1) % 4;
    return;
  }
  const winner = tnTrickWinner(sim.trick, sim.shown ? sim.trump : -1);
  sim.points[tnTeam(winner)]! += tnTrickPoints(sim.trick);
  sim.trick = [];
  sim.current = winner;
}

function simRun(sim: Sim): void {
  for (let guard = 0; guard < 80 && sim.hands[sim.current]!.length > 0; guard++) {
    simApply(sim, mediumChoice(simView(sim, sim.current)));
  }
}

/** +1 when the round goes `seat`'s side's way, −1 when not, 0 when it doesn't count. */
function outcome(sim: Sim, target: number, seat: number): number {
  if (!sim.shown) return 0;
  const side = tnTeam(sim.bidder);
  const made = sim.points[side]! >= target;
  return made === (tnTeam(seat) === side) ? 1 : -1;
}

function shuffled(cards: readonly number[], random: Random): number[] {
  const pool = [...cards];
  for (let i = pool.length - 1; i > 0; i--) {
    const j = random.int(i + 1);
    [pool[i], pool[j]] = [pool[j]!, pool[i]!];
  }
  return pool;
}

const knownHand = (state: TnState, seat: number) =>
  state.hands[seat]!.filter((c) => c.card >= 0).map((c) => c.card);
const trumpFor = (state: TnState, seat: number) =>
  state.shown || seat === state.bidder ? state.trump : -1;

function viewOf(state: TnState, seat: number): TnView {
  const hand = knownHand(state, seat);
  const seen = new Set([...state.played, ...state.trick].map((p) => p.card));
  return {
    seat,
    hand,
    trump: trumpFor(state, seat),
    shown: state.shown,
    bidder: state.bidder,
    trick: state.trick,
    mustTrump: state.mustTrump === seat,
    out: TN_DECK.filter((c) => !seen.has(c) && !hand.includes(c)),
  };
}

/** Suits each seat has shown it lacks (it didn't follow, or didn't trump after asking). */
function voidsOf(state: TnState): boolean[][] {
  const voids = [0, 1, 2, 3].map(() => [false, false, false, false]);
  const plays = [...state.played, ...state.trick];
  const asked = new Map(state.asks.map((a) => [a.at, a.seat]));
  for (let i = 0; i < plays.length; i += 4) {
    const trick = plays.slice(i, i + 4);
    const led = suitOf(trick[0]!.card);
    trick.forEach((play, j) => {
      if (suitOf(play.card) !== led) voids[play.seat]![led] = true;
      if (asked.get(i + j) === play.seat && state.shown && suitOf(play.card) !== state.trump) {
        voids[play.seat]![state.trump] = true;
      }
    });
  }
  return voids;
}

/**
 * A deal of the cards `seat` hasn't seen to the others, keeping the suits they showed out of,
 * and the trump suit if `seat` doesn't know it.
 */
function sampleWorld(
  state: TnState,
  seat: number,
  random: Random,
): { hands: number[][]; trump: number } {
  const seen = new Set([...state.played, ...state.trick].map((p) => p.card));
  const hands: number[][] = [0, 1, 2, 3].map(() => []);
  hands[seat] = knownHand(state, seat);
  if (state.pair >= 0 && state.pair !== seat) {
    hands[state.pair] = state.pairCards.filter((c) => !seen.has(c));
  }
  const placed = new Set(hands.flat());
  const pool = shuffled(
    TN_DECK.filter((c) => !seen.has(c) && !placed.has(c)),
    random,
  );
  const sizes = state.hands.map((h) => h.length);
  const voids = voidsOf(state);
  const others = [0, 1, 2, 3].filter((s) => s !== seat);
  for (const card of pool) {
    const open = others.filter((s) => hands[s]!.length < sizes[s]!);
    const fits = open.filter((s) => !voids[s]![suitOf(card)]);
    const choices = fits.length > 0 ? fits : open;
    if (choices.length === 0) break;
    hands[choices[random.int(choices.length)]!]!.push(card);
  }
  const known = trumpFor(state, seat);
  if (known >= 0) return { hands, trump: known };
  // The bidder picked the trumps: take its strongest suit in this deal.
  const bidder = hands[state.bidder] ?? [];
  return { hands, trump: bidder.length > 0 ? strongestSuit(bidder) : random.int(4) };
}

/** The suit a hand is strongest in: length first, then card points. */
function strongestSuit(hand: readonly number[]): number {
  return minBy([0, 1, 2, 3], (s) => {
    const cards = hand.filter((c) => suitOf(c) === s);
    return -(cards.length * 4 + cards.reduce((sum, c) => sum + tnPoints(c), 0));
  });
}

/** A play-out of the rest of this round from the state, in one sampled world. */
function simFrom(state: TnState, world: { hands: number[][]; trump: number }): Sim {
  return {
    hands: world.hands.map((h) => [...h]),
    trump: world.trump,
    shown: state.shown,
    bidder: state.bidder,
    trick: [...state.trick],
    current: state.current,
    points: [...state.points],
    played: new Set([...state.played, ...state.trick].map((p) => p.card)),
    mustTrump: state.mustTrump,
  };
}

/**
 * The points `seat`'s side takes on average with each suit as trumps, from its first four
 * cards: the other 28 dealt at random, the round played out with `seat` as the bidder.
 */
export function tnBidStrength(state: TnState, seat: number, random: Random, samples: number) {
  const mine = knownHand(state, seat);
  const pool = TN_DECK.filter((c) => !mine.includes(c));
  const totals = [0, 0, 0, 0];
  for (let k = 0; k < samples; k++) {
    const deck = shuffled(pool, random);
    const hands = [0, 1, 2, 3].map(() => [] as number[]);
    hands[seat] = [...mine, ...deck.splice(0, 8 - mine.length)];
    for (let s = 0; s < 4; s++) if (s !== seat) hands[s] = deck.splice(0, 8);
    for (let suit = 0; suit < 4; suit++) {
      const sim: Sim = {
        hands: hands.map((h) => [...h]),
        trump: suit,
        shown: false,
        bidder: seat,
        trick: [],
        current: state.leader,
        points: [0, 0],
        played: new Set(),
        mustTrump: -1,
      };
      simRun(sim);
      totals[suit]! += sim.points[tnTeam(seat)]!;
    }
  }
  return totals.map((t) => t / samples);
}

/** The suit to pick as trumps, and what it is worth (only suits the hand holds). */
function bestSuit(state: TnState, seat: number, random: Random, samples: number) {
  const strength = tnBidStrength(state, seat, random, samples);
  const held = [0, 1, 2, 3].filter((s) => knownHand(state, seat).some((c) => suitOf(c) === s));
  const suit = minBy(held.length > 0 ? held : [0, 1, 2, 3], (s) => -strength[s]!);
  return { suit, points: strength[suit]! };
}

function chooseBid(state: TnState, level: BotLevel, random: Random, legal: TnMove[]): TnMove {
  const seat = state.current;
  const forced = !legal.some((m) => 'bid' in m && m.bid === 0);
  const need = Math.max(TN_MIN_BID, state.bid + 1);
  if (forced) return { bid: need };
  if (need > TN_MAX_BID) return { bid: 0 };
  let limit: number;
  if (level === 'easy') {
    const hand = knownHand(state, seat);
    limit = 13 + hand.reduce((sum, c) => sum + tnPoints(c), 0) + random.int(4);
  } else {
    const { points } = bestSuit(state, seat, random, level === 'hard' ? 16 : 10);
    limit = Math.floor(points + BID_MARGIN[level]);
  }
  // Don't take the bid from a partner without a clearly better hand.
  const partner = state.bidder >= 0 && tnTeam(state.bidder) === tnTeam(seat);
  if (partner && limit < state.bid + 2) return { bid: 0 };
  return limit >= need ? { bid: need } : { bid: 0 };
}

function chooseTrump(state: TnState, level: BotLevel, random: Random): number {
  const seat = state.current;
  if (level === 'easy') return strongestSuit(knownHand(state, seat));
  return bestSuit(state, seat, random, level === 'hard' ? 24 : 14).suit;
}

/** Double (an opponent) or redouble (the bidder) when the play-outs mostly go its way. */
function chooseDouble(state: TnState, level: BotLevel, random: Random): boolean {
  if (level === 'easy') return false;
  const seat = state.current;
  const samples = level === 'hard' ? 24 : 14;
  let good = 0;
  for (let k = 0; k < samples; k++) {
    const sim = simFrom(state, sampleWorld(state, seat, random));
    sim.current = state.leader;
    simRun(sim);
    if (outcome(sim, state.target, seat) > 0) good++;
  }
  return good / samples >= (state.phase === 'redouble' ? REDOUBLE_RATE : DOUBLE_RATE);
}

function hardPlay(state: TnState, random: Random, legal: TnMove[]): TnMove {
  const seat = state.current;
  const moves = legal.filter((m) => 'play' in m || 'ask' in m);
  const worlds = Array.from({ length: 14 }, () => sampleWorld(state, seat, random));
  let best = -Infinity;
  let pick = moves[0]!;
  for (const move of moves) {
    let total = 0;
    for (const world of worlds) {
      const sim = simFrom(state, world);
      simApply(sim, 'play' in move ? move.card : 'ask');
      simRun(sim);
      total += outcome(sim, state.target, seat) * 10 + sim.points[tnTeam(seat)]! * 0.3;
    }
    if (total > best) {
      best = total;
      pick = move;
    }
  }
  return pick;
}

function mediumPlay(state: TnState, legal: TnMove[]): TnMove {
  const choice = mediumChoice(viewOf(state, state.current));
  if (choice === 'ask') {
    const ask = legal.find((m) => 'ask' in m);
    if (ask) return ask;
  }
  return (
    legal.find((m) => 'play' in m && m.card === choice) ??
    legal.find((m) => 'play' in m) ??
    legal[0]!
  );
}

/** The computer's move for the current seat; `legal` is the rules' list for that seat. */
export function chooseTnMove(
  state: TnState,
  level: BotLevel,
  random: Random,
  legal: TnMove[],
): TnMove {
  if (legal.length <= 1) return legal[0]!;
  // Showing a pair always helps the side that holds it.
  const pair = legal.find((m) => 'pair' in m);
  if (pair) return pair;
  switch (state.phase) {
    case 'bid':
      return chooseBid(state, level, random, legal);
    case 'trump':
      return { trump: chooseTrump(state, level, random) };
    case 'double':
    case 'redouble':
      return { double: chooseDouble(state, level, random) };
    case 'play':
      if (level === 'easy') return legal[random.int(legal.length)]!;
      return level === 'hard' ? hardPlay(state, random, legal) : mediumPlay(state, legal);
    default:
      return legal[0]!;
  }
}
