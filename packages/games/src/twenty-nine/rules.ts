// 29 (Phase 48, ADR 0055): four players in two partnerships (seats 0 and 2 against 1 and 3), a
// 32-card deck ranked J 9 A 10 K Q 8 7, card points J 3, 9 2, A 1, 10 1 (28 in all). Each round
// everyone gets four cards and bids for the points their side will take (16 to 28, or pass); the
// high bidder picks a trump suit in secret; four more cards each; the opponents may double and
// the bidder redouble. A player who can't follow suit may ask to see the trumps (and must then
// trump if they can); trumps count from that trick on. The king and queen of trumps in one hand
// ("pair") move the bid 4 points their side's way. Making the bid wins a game point (doubled 2,
// redoubled 4), failing loses one; a partnership at +target wins, at −target loses.
//
// With friends the dealer deals as in Call Bridge (ADR 0052), in two halves: the first four
// cards each before the bidding and the other four once the trumps are chosen. The trump suit is
// a commitment from the bidder's seat secret, opened when someone asks; every card played is
// proved, and the dealer's shown secret checks the deal and every play at the round's end.
import {
  GameType,
  fromBase64,
  toBase64,
  type MessageInitShape,
  type TwentyNineMoveSchema,
} from '@pingdost/protocol';

import { chooseTnMove } from './bot';
import {
  canFollow,
  holdsPair,
  isPairCard,
  isTnCard,
  TN_DECK,
  TN_KING_RANK,
  TN_MAX_BID,
  TN_MIN_BID,
  TN_QUEEN_RANK,
  tnFollow,
  tnTeam,
  tnTrickPoints,
  tnTrickWinner,
  type TnPlay,
} from './cards';
import { suitOf } from '../call-bridge/rules';
import { concatBytes, hashStream, shuffleDeck, soloDeck, u32 } from '../core/deck';
import { sameBytes, type Sha256 } from '../core/fair-dice';
import {
  activeSeats,
  placesFrom,
  restoreCore,
  turnCore,
  type Knowledge,
  type NetSetup,
  type NetStep,
  type PlayWire,
  type TurnCore,
  type TurnPace,
  type TurnRules,
} from '../core/turn';

/** Game points a partnership plays to. */
export const TN_TARGETS = [2, 4, 6] as const;
/** With friends every seat commits to its deals at join: 16 each, so 64 rounds at most. */
export const TN_MAX_ROUNDS = 64;
const DEALS_PER_SEAT = TN_MAX_ROUNDS / 4;
const COMMIT = 16;
const HALF = 4;
const SEATS = 4;

export interface TnSettings {
  /** Game points to win (falling to minus this loses): 2, 4 or 6. */
  target: number;
}

export type TnPhase =
  'deal' | 'bid' | 'trump' | 'more' | 'double' | 'redouble' | 'play' | 'show' | 'reveal' | 'done';

/** A card in a hand: its position in the dealt deck, and the card (−1 while hidden). */
export interface TnCard {
  p: number;
  card: number;
}

export interface TnRound {
  dealer: number;
  bidder: number;
  bid: number;
  /** The bid after a pair. */
  target: number;
  /** 1, 2 (doubled) or 4 (redoubled). */
  doubled: number;
  /** Who showed the pair (−1: nobody). */
  pair: number;
  /** −1: the trumps were never shown. */
  trump: number;
  /** Card points taken by each partnership. */
  points: number[];
  /** Game points to the bidder's side (0: the round didn't count). */
  result: number;
  /** A seat caught breaking a rule when the deal was shown (−1: none). */
  revoked: number;
}

export interface TnState extends TurnCore {
  /** 0-based. */
  round: number;
  dealer: number;
  phase: TnPhase;
  /** The cards dealt so far. */
  hands: TnCard[][];
  /** Solo: each seat's second four cards until they are dealt. */
  stock: TnCard[][];
  /** The auction: each seat's last bid (0: hasn't bid yet, −1: passed). */
  bids: number[];
  bid: number;
  bidder: number;
  /**
   * The trump suit. Solo: set once chosen (the boards show it only when shown or to the bidder;
   * the computer players only look when they may). With friends: −1 until shown, except in the
   * bidder's own view.
   */
  trump: number;
  shown: boolean;
  /** The trick (0-based) in which the trumps were shown, −1 before. */
  shownAt: number;
  /** With friends: who asked, while the bidder shows the trumps. */
  asker: number;
  /** The seat that asked for the trumps and must now play one if it holds any (−1). */
  mustTrump: number;
  /** With friends: the bidder's commitment to the trump suit (base64). */
  hide: string;
  doubled: number;
  pair: number;
  /** The king and queen of trumps once a pair is shown (they stay in the hand until played). */
  pairCards: number[];
  /** The points the bidder's side needs: the bid, moved by a pair. */
  target: number;
  trick: TnPlay[];
  leader: number;
  lastTrick: { plays: TnPlay[]; winner: number } | null;
  /** This round's cards in the order played. */
  played: TnPlay[];
  /** Each finished trick's winner. */
  winners: number[];
  /** Card points by partnership this round. */
  points: number[];
  /** Who asked for the trumps, and the index in `played` of their next card. */
  asks: { seat: number; at: number }[];
  /** Game points by partnership. */
  scores: number[];
  history: TnRound[];
  /** With friends: this round's card commitments and deal salt, and each seat's deal commitments. */
  commits: string;
  dealSalt: string;
  dealerCommits: string[];
  /** A dealer's shown secret did not match its deal. */
  badDeal: boolean;
  /** Solo: the random state the next deal comes from. */
  rng: number;
  settings: TnSettings;
}

export interface TnProof {
  p: number;
  card: number;
  nonce: string;
}

export type TnMove =
  /** A bid, 16 to 28; 0 passes. */
  | { bid: number }
  /** The bidder picks the trumps (with friends it goes out as `hide`). */
  | { trump: number }
  | { hide: string }
  /** Double (or redouble), or not. */
  | { double: boolean }
  /** Can't follow suit: ask to see the trumps. */
  | { ask: true }
  /** With friends: the bidder shows the trumps. */
  | { show: number; nonce: string }
  /** The king and queen of trumps in one hand. */
  | { pair: true; proof?: TnProof[] }
  | { play: number; card: number; nonce?: string }
  | { deal: string }
  | { more: true }
  | { reveal: string };

const after = (seat: number) => (seat + 1) % SEATS;
const zeros = (n: number) => Array.from({ length: n }, () => 0);
const fours = <T>(make: (seat: number) => T) => Array.from({ length: SEATS }, (_, s) => make(s));

// The deal (with friends)

const encoder = new TextEncoder();
const D_SECRET = encoder.encode('pingdost/game/29/deal-secret/v1');
const D_COMMIT = encoder.encode('pingdost/game/29/deal-commit/v1');
const D_SEED = encoder.encode('pingdost/game/29/deal-seed/v1');
const D_NONCE = encoder.encode('pingdost/game/29/deal-nonce/v1');
const D_CARD = encoder.encode('pingdost/game/29/deal-card/v1');
const D_TRUMP = encoder.encode('pingdost/game/29/trump/v1');
const D_TRUMP_NONCE = encoder.encode('pingdost/game/29/trump-nonce/v1');

/** Each seat deals once every four rounds: its nth deal uses its nth secret. */
const dealIndex = (round: number) => Math.floor(round / SEATS);

export function tnDealerSecret(sha256: Sha256, seed: Uint8Array, deal: number): Uint8Array {
  return sha256(concatBytes(D_SECRET, seed, u32(deal)));
}

const dealerCommitment = (sha256: Sha256, secret: Uint8Array) =>
  sha256(concatBytes(D_COMMIT, secret)).slice(0, COMMIT);

/** What a seat commits to at join: one commitment per deal it may make. */
export function tnSeatData(seed: Uint8Array, sha256: Sha256): Uint8Array {
  const out = new Uint8Array(DEALS_PER_SEAT * COMMIT);
  for (let d = 0; d < DEALS_PER_SEAT; d++) {
    out.set(dealerCommitment(sha256, tnDealerSecret(sha256, seed, d)), d * COMMIT);
  }
  return out;
}

export interface TnDeal {
  /** The card at each position: seat s holds 4s … 4s + 3, then 16 + 4s … 16 + 4s + 3. */
  deck: number[];
  nonces: Uint8Array[];
  commitments: Uint8Array;
}

function cardCommitment(
  sha256: Sha256,
  gameId: Uint8Array,
  round: number,
  p: number,
  card: number,
  nonce: Uint8Array,
): Uint8Array {
  return sha256(concatBytes(D_CARD, gameId, u32(round), u32(p), Uint8Array.of(card), nonce)).slice(
    0,
    COMMIT,
  );
}

/** A round's whole deal from the dealer's secret and the deal salt. */
export function tnDealFrom(
  sha256: Sha256,
  secret: Uint8Array,
  salt: Uint8Array,
  gameId: Uint8Array,
  round: number,
): TnDeal {
  const order = shuffleDeck(
    hashStream(sha256, sha256(concatBytes(D_SEED, secret, salt, gameId, u32(round)))),
    TN_DECK.length,
  );
  const deck = order.map((i) => TN_DECK[i]!);
  const nonces = deck.map((_, p) => sha256(concatBytes(D_NONCE, secret, u32(p))).slice(0, COMMIT));
  const commitments = new Uint8Array(deck.length * COMMIT);
  deck.forEach((card, p) =>
    commitments.set(cardCommitment(sha256, gameId, round, p, card, nonces[p]!), p * COMMIT),
  );
  return { deck, nonces, commitments };
}

/** The positions a seat holds in a half (0: the first four cards, 1: the second). */
const positionsOf = (seat: number, half: number) =>
  Array.from({ length: HALF }, (_, i) => half * 16 + seat * HALF + i);
const seatOfPosition = (p: number) => Math.floor((p % 16) / HALF);
/** The private deal events of a round: two per round. */
const dealRound = (round: number, half: number) => round * 2 + half;

function handData(deal: TnDeal, seat: number, half: number): Uint8Array {
  const out = new Uint8Array(HALF * (1 + COMMIT));
  positionsOf(seat, half).forEach((p, i) => {
    out[i * 17] = deal.deck[p]!;
    out.set(deal.nonces[p]!, i * 17 + 1);
  });
  return out;
}

function readHand(
  data: Uint8Array,
  seat: number,
  half: number,
): { p: number; card: number; nonce: Uint8Array }[] {
  if (data.length !== HALF * 17) return [];
  return positionsOf(seat, half).map((p, i) => ({
    p,
    card: data[i * 17]!,
    nonce: data.slice(i * 17 + 1, i * 17 + 17),
  }));
}

function trumpNonce(sha256: Sha256, seed: Uint8Array, round: number): Uint8Array {
  return sha256(concatBytes(D_TRUMP_NONCE, seed, u32(round))).slice(0, COMMIT);
}

export function tnTrumpCommitment(
  sha256: Sha256,
  gameId: Uint8Array,
  round: number,
  suit: number,
  nonce: Uint8Array,
): Uint8Array {
  return sha256(concatBytes(D_TRUMP, gameId, u32(round), Uint8Array.of(suit), nonce)).slice(
    0,
    COMMIT,
  );
}

/** The bidder works out the suit it hid from its own seat secret. */
function hiddenTrump(state: TnState, knows: Knowledge): number {
  if (!knows.seed || !state.hide) return -1;
  const nonce = trumpNonce(knows.sha256, knows.seed, state.round);
  const hide = fromBase64(state.hide);
  for (let suit = 0; suit < 4; suit++) {
    if (sameBytes(tnTrumpCommitment(knows.sha256, knows.gameId, state.round, suit, nonce), hide))
      return suit;
  }
  return -1;
}

// The round

function freshRound(): Omit<
  TnState,
  | keyof TurnCore
  | 'round'
  | 'dealer'
  | 'phase'
  | 'hands'
  | 'stock'
  | 'leader'
  | 'scores'
  | 'history'
  | 'commits'
  | 'dealSalt'
  | 'dealerCommits'
  | 'badDeal'
  | 'rng'
  | 'settings'
> {
  return {
    bids: zeros(SEATS),
    bid: 0,
    bidder: -1,
    trump: -1,
    shown: false,
    shownAt: -1,
    asker: -1,
    mustTrump: -1,
    hide: '',
    doubled: 1,
    pair: -1,
    pairCards: [],
    target: 0,
    trick: [],
    lastTrick: null,
    played: [],
    winners: [],
    points: [0, 0],
    asks: [],
  };
}

/** A new round: the first four cards each (solo: the other four wait in `stock`). */
function newRound(state: TnState, deck: number[] | null): TnState {
  const half = (seat: number, h: number) =>
    positionsOf(seat, h).map((p) => ({ p, card: deck ? deck[p]! : -1 }));
  const first = after(state.dealer);
  return {
    ...state,
    ...freshRound(),
    phase: 'bid',
    hands: fours((s) => half(s, 0)),
    stock: fours((s) => (deck ? half(s, 1) : [])),
    leader: first,
    current: first,
  };
}

function soloDeal(rng: number): { rng: number; deck: number[] } {
  const dealt = soloDeck(rng, TN_DECK.length);
  return { rng: dealt.rng, deck: dealt.deck.map((i) => TN_DECK[i]!) };
}

/** Places: the winning partnership first, then the other; seats that left come last. */
function teamPlaces(state: TnState, winner: number | null): number[] {
  const active = activeSeats(state);
  if (winner === null) return placesFrom(SEATS, [active], state.leftOrder);
  const groups = [
    active.filter((s) => tnTeam(s) === winner),
    active.filter((s) => tnTeam(s) !== winner),
  ].filter((g) => g.length > 0);
  return placesFrom(SEATS, groups, state.leftOrder);
}

/** The round is over: game points, history, then the next round (solo deals it) or the end. */
function endRound(state: TnState, revoked: number, solo: boolean): TnState {
  const side = tnTeam(state.bidder);
  let result = 0;
  if (revoked >= 0) {
    result = (tnTeam(revoked) === side ? -1 : 1) * state.doubled;
  } else if (state.shown) {
    result = (state.points[side]! >= state.target ? 1 : -1) * state.doubled;
  }
  const scores = state.scores.map((v, t) => (t === side ? v + result : v));
  const history: TnRound[] = [
    ...state.history,
    {
      dealer: state.dealer,
      bidder: state.bidder,
      bid: state.bid,
      target: state.target,
      doubled: state.doubled,
      pair: state.pair,
      trump: state.shown ? state.trump : -1,
      points: state.points,
      result,
      revoked,
    },
  ];
  const done: TnState = {
    ...state,
    scores,
    history,
    round: state.round + 1,
    trick: [],
    mustTrump: -1,
  };
  const goal = state.settings.target;
  let winner: number | null | undefined;
  if (scores[side]! >= goal) winner = side;
  else if (scores[side]! <= -goal) winner = 1 - side;
  else if (done.round >= TN_MAX_ROUNDS) {
    winner = scores[0] === scores[1] ? null : scores[0]! > scores[1]! ? 0 : 1;
  }
  if (winner !== undefined) return { ...done, phase: 'done', ranks: teamPlaces(done, winner) };
  const dealer = after(state.dealer);
  if (solo) {
    const { rng, deck } = soloDeal(state.rng);
    return newRound({ ...done, dealer, rng }, deck);
  }
  return {
    ...done,
    ...freshRound(),
    dealer,
    phase: 'deal',
    current: dealer,
    leader: after(dealer),
    hands: fours(() => []),
    stock: fours(() => []),
    lastTrick: state.lastTrick,
    commits: '',
    dealSalt: '',
  };
}

function setup(_seats: number, settings: TnSettings, first: number): TnState {
  return {
    ...turnCore(SEATS, first),
    ...freshRound(),
    round: 0,
    dealer: first,
    phase: 'deal',
    hands: fours(() => []),
    stock: fours(() => []),
    leader: after(first),
    scores: [0, 0],
    history: [],
    commits: '',
    dealSalt: '',
    dealerCommits: fours(() => ''),
    badDeal: false,
    rng: 0,
    settings,
  };
}

const knownHand = (state: TnState, seat: number) =>
  state.hands[seat]!.filter((c) => c.card >= 0).map((c) => c.card);

/** The trumps as `seat` knows them (−1 while hidden from it). */
export function tnTrumpFor(state: TnState, seat: number): number {
  return state.shown || (seat >= 0 && seat === state.bidder) ? state.trump : -1;
}

/** The dealer bids by force when the other three have passed. */
export function tnForcedBid(state: TnState): boolean {
  return (
    state.phase === 'bid' &&
    state.current === state.dealer &&
    state.bid === 0 &&
    state.bids.every((b, s) => s === state.dealer || b < 0)
  );
}

function bidMoves(state: TnState): TnMove[] {
  const bids: TnMove[] = [];
  for (let v = Math.max(TN_MIN_BID, state.bid + 1); v <= TN_MAX_BID; v++) bids.push({ bid: v });
  return tnForcedBid(state) ? bids : [{ bid: 0 }, ...bids];
}

function bidMade(state: TnState, value: number): TnState {
  const seat = state.current;
  const bids = state.bids.map((b, s) => (s === seat ? (value === 0 ? -1 : value) : b));
  let next: TnState = { ...state, bids, turns: state.turns + 1 };
  if (value > 0) next = { ...next, bid: value, bidder: seat, target: value };
  const open = bids.filter((b) => b >= 0).length;
  if (open === 1 && next.bid > 0) return { ...next, phase: 'trump', current: next.bidder };
  let c = after(seat);
  while (bids[c]! < 0) c = after(c);
  return { ...next, current: c };
}

/** The second four cards each are dealt: then the opponents may double. */
function secondHalf(state: TnState, hands: TnCard[][]): TnState {
  return {
    ...state,
    hands,
    stock: fours(() => []),
    phase: 'double',
    current: after(state.bidder),
  };
}

function doubleMade(state: TnState, yes: boolean): TnState {
  const turns = state.turns + 1;
  const play = { phase: 'play' as const, current: state.leader };
  if (state.phase === 'double') {
    if (yes) return { ...state, turns, doubled: 2, phase: 'redouble', current: state.bidder };
    const second = (state.bidder + 3) % SEATS;
    if (state.current !== second) return { ...state, turns, current: second };
    return { ...state, turns, ...play };
  }
  return { ...state, turns, doubled: yes ? 4 : 2, ...play };
}

/** Whether `seat` may ask for the trumps now (it can't follow the suit led). */
function canAsk(state: TnState, seat: number): boolean {
  if (state.phase !== 'play' || state.shown || state.trick.length === 0) return false;
  if (state.hands[seat]!.some((c) => c.card < 0)) return false;
  return !canFollow(knownHand(state, seat), state.trick);
}

/** Whether `seat`'s partnership has taken a trick since the trumps were shown. */
function wonSinceShown(state: TnState, seat: number): boolean {
  return (
    state.shownAt >= 0 && state.winners.slice(state.shownAt).some((w) => tnTeam(w) === tnTeam(seat))
  );
}

/**
 * The pair (king and queen of trumps in one hand) may be shown once the trumps are, after the
 * holder's side has taken a trick from then on, while both cards are still held.
 */
export function tnCanPair(state: TnState, seat: number): boolean {
  return (
    state.phase === 'play' &&
    state.shown &&
    state.pair < 0 &&
    wonSinceShown(state, seat) &&
    holdsPair(knownHand(state, seat), state.trump)
  );
}

/** The cards `seat` may play now. */
function playable(state: TnState, seat: number): number[] {
  const hand = knownHand(state, seat);
  if (state.mustTrump === seat) {
    const trumps = hand.filter((c) => suitOf(c) === state.trump);
    return trumps.length > 0 ? trumps : hand;
  }
  return tnFollow(hand, state.trick);
}

function askMade(state: TnState, solo: boolean): TnState {
  const seat = state.current;
  const asks = [...state.asks, { seat, at: state.played.length }];
  const turns = state.turns + 1;
  if (solo) {
    return {
      ...state,
      asks,
      turns,
      shown: true,
      shownAt: state.winners.length,
      mustTrump: seat,
    };
  }
  return { ...state, asks, turns, phase: 'show', asker: seat, current: state.bidder };
}

function pairMade(state: TnState, revealed: TnProof[] | null): TnState {
  const seat = state.current;
  const side = tnTeam(seat) === tnTeam(state.bidder);
  const target = side
    ? Math.max(TN_MIN_BID, state.target - 4)
    : Math.min(TN_MAX_BID, state.target + 4);
  const pairCards = [state.trump * 13 + TN_KING_RANK, state.trump * 13 + TN_QUEEN_RANK];
  // With friends the two cards are now known to everyone.
  const hands = revealed
    ? state.hands.map((h, s) =>
        s !== seat
          ? h
          : h.map((c) => {
              const shown = revealed.find((r) => r.p === c.p);
              return shown ? { p: c.p, card: shown.card } : c;
            }),
      )
    : state.hands;
  return { ...state, hands, pair: seat, pairCards, target, turns: state.turns + 1 };
}

/** A card played: shared by the solo and the friend paths. */
function playCard(state: TnState, move: { play: number; card: number }, solo: boolean): TnState {
  const seat = state.current;
  const hands = state.hands.map((h, s) => (s === seat ? h.filter((c) => c.p !== move.play) : h));
  const play = { seat, card: move.card, p: move.play };
  const trick = [...state.trick, play];
  let next: TnState = {
    ...state,
    hands,
    trick,
    played: [...state.played, play],
    mustTrump: state.mustTrump === seat ? -1 : state.mustTrump,
    turns: state.turns + 1,
  };
  if (trick.length < SEATS) return { ...next, current: after(seat) };
  const winner = tnTrickWinner(trick, next.shown ? next.trump : -1);
  const won = tnTrickPoints(trick);
  next = {
    ...next,
    points: next.points.map((v, t) => (t === tnTeam(winner) ? v + won : v)),
    winners: [...next.winners, winner],
    trick: [],
    lastTrick: { plays: trick, winner },
    leader: winner,
    current: winner,
  };
  if (hands.every((h) => h.length === 0)) {
    return solo ? endRound(next, -1, true) : { ...next, phase: 'reveal', current: next.dealer };
  }
  return next;
}

function legal(state: TnState): TnMove[] {
  if (state.ranks) return [];
  switch (state.phase) {
    case 'bid':
      return bidMoves(state);
    case 'trump':
      return [0, 1, 2, 3].map((trump) => ({ trump }));
    case 'double':
    case 'redouble':
      return [{ double: true }, { double: false }];
    case 'play': {
      const seat = state.current;
      if (state.hands[seat]!.some((c) => c.card < 0)) return [];
      const moves: TnMove[] = [];
      if (tnCanPair(state, seat)) moves.push({ pair: true });
      const allowed = new Set(playable(state, seat));
      for (const c of state.hands[seat]!) {
        if (allowed.has(c.card)) moves.push({ play: c.p, card: c.card });
      }
      if (canAsk(state, seat)) moves.push({ ask: true });
      return moves;
    }
    default:
      return [];
  }
}

function isLegal(state: TnState, move: TnMove): boolean {
  if (state.ranks) return false;
  if ('bid' in move) {
    return (
      state.phase === 'bid' &&
      Number.isInteger(move.bid) &&
      bidMoves(state).some((m) => 'bid' in m && m.bid === move.bid)
    );
  }
  if ('trump' in move) {
    return (
      state.phase === 'trump' && Number.isInteger(move.trump) && move.trump >= 0 && move.trump < 4
    );
  }
  if ('double' in move) {
    return (
      (state.phase === 'double' || state.phase === 'redouble') && typeof move.double === 'boolean'
    );
  }
  if ('ask' in move) return canAsk(state, state.current);
  if ('pair' in move) return tnCanPair(state, state.current);
  if ('play' in move) {
    if (state.phase !== 'play') return false;
    const owned = state.hands[state.current]!.find((c) => c.p === move.play);
    if (!owned || owned.card !== move.card) return false;
    return playable(state, state.current).includes(move.card);
  }
  return false;
}

function apply(state: TnState, move: TnMove): TnState {
  if (!isLegal(state, move)) return state;
  if ('bid' in move) return bidMade(state, move.bid);
  if ('trump' in move) {
    const hands = state.hands.map((h, s) => [...h, ...state.stock[s]!]);
    return secondHalf({ ...state, trump: move.trump, turns: state.turns + 1 }, hands);
  }
  if ('double' in move) return doubleMade(state, move.double);
  if ('ask' in move) return askMade(state, true);
  if ('pair' in move) return pairMade(state, null);
  if ('play' in move) return playCard(state, move, true);
  return state;
}

// Friends: dealing, the hidden trumps, proved cards (ADR 0052, 0055)

function dealerDeal(state: TnState, knows: Knowledge): TnDeal | null {
  if (!knows.seed || !state.dealSalt) return null;
  return tnDealFrom(
    knows.sha256,
    tnDealerSecret(knows.sha256, knows.seed, dealIndex(state.round)),
    fromBase64(state.dealSalt),
    knows.gameId,
    state.round,
  );
}

/** This seat's cards this round with their nonces: from the private deals or its own secret. */
function myCards(
  state: TnState,
  seat: number,
  knows: Knowledge,
): { p: number; card: number; nonce: Uint8Array }[] {
  if (seat === state.dealer) {
    const deal = dealerDeal(state, knows);
    if (!deal) return [];
    return [0, 1].flatMap((half) =>
      positionsOf(seat, half).map((p) => ({ p, card: deal.deck[p]!, nonce: deal.nonces[p]! })),
    );
  }
  return [0, 1].flatMap((half) => {
    const dealt = [...knows.deals]
      .reverse()
      .find((d) => d.round === dealRound(state.round, half) && d.from === state.dealer);
    return dealt ? readHand(dealt.data, seat, half) : [];
  });
}

function commitmentAt(state: TnState, p: number): Uint8Array | null {
  if (!state.commits) return null;
  const all = fromBase64(state.commits);
  return all.length === TN_DECK.length * COMMIT ? all.slice(p * COMMIT, (p + 1) * COMMIT) : null;
}

/** A card shown with its nonce matches what the dealer committed to at its position. */
function provedCard(
  state: TnState,
  step: NetStep,
  p: number,
  card: number,
  nonce: string | undefined,
): boolean {
  if (!nonce || !isTnCard(card) || !Number.isInteger(p) || p < 0 || p >= TN_DECK.length)
    return false;
  if (seatOfPosition(p) !== state.current) return false;
  const held = state.hands[state.current]!.find((c) => c.p === p);
  if (!held || (held.card >= 0 && held.card !== card)) return false;
  const commitment = commitmentAt(state, p);
  if (!commitment) return false;
  return sameBytes(
    cardCommitment(step.sha256, step.gameId, state.round, p, card, fromBase64(nonce)),
    commitment,
  );
}

/**
 * The first rule broken this round, found once every hand is known: not following suit, asking
 * for the trumps while able to follow, or not trumping after asking with a trump in hand.
 */
export function tnFindRevoke(deck: readonly number[], state: TnState): number {
  const hands = fours((s) => [0, 1].flatMap((h) => positionsOf(s, h).map((p) => deck[p]!)));
  const asked = new Map(state.asks.map((a) => [a.at, a.seat]));
  for (let i = 0; i < state.played.length; i += SEATS) {
    const trick: TnPlay[] = [];
    for (let j = i; j < Math.min(i + SEATS, state.played.length); j++) {
      const play = state.played[j]!;
      const hand = hands[play.seat]!;
      if (asked.get(j) === play.seat) {
        if (canFollow(hand, trick) || trick.length === 0) return play.seat;
        const trumps = hand.filter((c) => suitOf(c) === state.trump);
        if (trumps.length > 0 && suitOf(play.card) !== state.trump) return play.seat;
      } else if (!tnFollow(hand, trick).includes(play.card)) {
        return play.seat;
      }
      hands[play.seat] = hand.filter((c) => c !== play.card);
      trick.push(play);
    }
  }
  return -1;
}

function isLegalNet(state: TnState, move: TnMove, step: NetStep): boolean {
  if (state.ranks) return false;
  if ('deal' in move) {
    return state.phase === 'deal' && fromBase64(move.deal).length === TN_DECK.length * COMMIT;
  }
  if ('more' in move) return state.phase === 'more';
  if ('reveal' in move) {
    if (state.phase !== 'reveal') return false;
    const commits = state.dealerCommits[state.dealer];
    if (!commits) return false;
    const d = dealIndex(state.round);
    const expected = fromBase64(commits).slice(d * COMMIT, (d + 1) * COMMIT);
    return (
      expected.length === COMMIT &&
      sameBytes(dealerCommitment(step.sha256, fromBase64(move.reveal)), expected)
    );
  }
  if ('hide' in move) return state.phase === 'trump' && fromBase64(move.hide).length === COMMIT;
  if ('show' in move) {
    if (state.phase !== 'show' || !Number.isInteger(move.show) || move.show < 0 || move.show > 3)
      return false;
    return sameBytes(
      tnTrumpCommitment(step.sha256, step.gameId, state.round, move.show, fromBase64(move.nonce)),
      fromBase64(state.hide),
    );
  }
  if ('bid' in move || 'double' in move) return isLegal(state, move);
  // Whether the asker could follow is checked when the deal is shown.
  if ('ask' in move) return state.phase === 'play' && !state.shown && state.trick.length > 0;
  if ('pair' in move) {
    if (state.phase !== 'play' || !state.shown || state.pair >= 0) return false;
    if (!wonSinceShown(state, state.current)) return false;
    const proof = move.proof ?? [];
    if (proof.length !== 2 || proof[0]!.p === proof[1]!.p) return false;
    const ranks = new Set(proof.map((c) => c.card % 13));
    if (!ranks.has(TN_KING_RANK) || !ranks.has(TN_QUEEN_RANK)) return false;
    return proof.every(
      (c) => isPairCard(c.card, state.trump) && provedCard(state, step, c.p, c.card, c.nonce),
    );
  }
  if ('play' in move) {
    // Following suit (and trumping after asking) is checked when the deal is shown.
    return state.phase === 'play' && provedCard(state, step, move.play, move.card, move.nonce);
  }
  return false;
}

function applyNet(state: TnState, move: TnMove, step: NetStep): TnState {
  if (!isLegalNet(state, move, step)) return state;
  if ('deal' in move) {
    const dealt: TnState = {
      ...state,
      commits: move.deal,
      dealSalt: toBase64(step.saltFor(state.dealer)),
      turns: state.turns + 1,
    };
    return newRound(dealt, null);
  }
  if ('more' in move) {
    const hands = state.hands.map((h, s) => [
      ...h,
      ...positionsOf(s, 1).map((p) => ({ p, card: -1 })),
    ]);
    return secondHalf({ ...state, turns: state.turns + 1 }, hands);
  }
  if ('hide' in move) {
    return {
      ...state,
      hide: move.hide,
      phase: 'more',
      current: state.dealer,
      turns: state.turns + 1,
    };
  }
  if ('show' in move) {
    return {
      ...state,
      phase: 'play',
      trump: move.show,
      shown: true,
      shownAt: state.winners.length,
      mustTrump: state.asker,
      current: state.asker,
      asker: -1,
      turns: state.turns + 1,
    };
  }
  if ('bid' in move) return bidMade(state, move.bid);
  if ('double' in move) return doubleMade(state, move.double);
  if ('ask' in move) return askMade(state, false);
  if ('pair' in move) return pairMade(state, move.proof ?? []);
  if ('play' in move) return playCard(state, move, false);
  if (!('reveal' in move)) return state;
  // The dealer shows its secret: check the deal it committed to, then every play.
  const deal = tnDealFrom(
    step.sha256,
    fromBase64(move.reveal),
    fromBase64(state.dealSalt),
    step.gameId,
    state.round,
  );
  const honest = toBase64(deal.commitments) === state.commits;
  const revoked = honest ? tnFindRevoke(deal.deck, state) : -1;
  return endRound(
    { ...state, turns: state.turns + 1, badDeal: state.badDeal || !honest },
    revoked,
    false,
  );
}

function personalize(state: TnState, seat: number, knows: Knowledge): TnState {
  if (seat < 0 || state.phase === 'deal' || state.phase === 'done') return state;
  const cards = myCards(state, seat, knows);
  const byP = new Map(cards.map((c) => [c.p, c.card]));
  const hands =
    byP.size === 0
      ? state.hands
      : state.hands.map((h, s) =>
          s !== seat ? h : h.map((c) => (c.card >= 0 ? c : { ...c, card: byP.get(c.p) ?? -1 })),
        );
  const trump = !state.shown && seat === state.bidder ? hiddenTrump(state, knows) : state.trump;
  return { ...state, hands, trump };
}

function prove(state: TnState, move: TnMove, seat: number, knows: Knowledge): TnMove {
  if ('trump' in move) {
    if (!knows.seed) return move;
    const nonce = trumpNonce(knows.sha256, knows.seed, state.round);
    return {
      hide: toBase64(tnTrumpCommitment(knows.sha256, knows.gameId, state.round, move.trump, nonce)),
    };
  }
  if ('play' in move) {
    const mine = myCards(state, seat, knows).find((c) => c.p === move.play);
    return mine ? { ...move, nonce: toBase64(mine.nonce) } : move;
  }
  if ('pair' in move) {
    const proof = myCards(state, seat, knows)
      .filter((c) => state.hands[seat]!.some((h) => h.p === c.p) && isPairCard(c.card, state.trump))
      .map((c) => ({ p: c.p, card: c.card, nonce: toBase64(c.nonce) }));
    return { pair: true, proof };
  }
  return move;
}

// Wire

function cardsToWire(cards: TnProof[]) {
  return {
    positions: cards.map((c) => c.p),
    cards: cards.map((c) => c.card + 1),
    nonces: concatBytes(...cards.map((c) => fromBase64(c.nonce))),
  };
}

function cardsFromWire(positions: number[], cards: number[], nonces: Uint8Array): TnProof[] {
  if (positions.length !== cards.length || nonces.length !== cards.length * COMMIT) return [];
  return cards.map((card, i) => ({
    p: positions[i]!,
    card: card - 1,
    nonce: toBase64(nonces.slice(i * COMMIT, (i + 1) * COMMIT)),
  }));
}

function wireValue(move: TnMove): MessageInitShape<typeof TwentyNineMoveSchema> {
  if ('bid' in move) return move.bid > 0 ? { bid: move.bid } : { pass: true };
  // A trump choice only travels as its commitment (`prove` turns it into `hide`).
  if ('trump' in move) return {};
  if ('hide' in move) return { trumpCommitment: fromBase64(move.hide) };
  if ('show' in move) return { trump: move.show + 1, trumpNonce: fromBase64(move.nonce) };
  if ('double' in move) return { doubling: move.double ? 1 : 2 };
  if ('ask' in move) return { ask: true };
  if ('pair' in move) return { pair: true, ...cardsToWire(move.proof ?? []) };
  if ('play' in move) {
    return cardsToWire([{ p: move.play, card: move.card, nonce: move.nonce ?? '' }]);
  }
  if ('deal' in move) return { commitments: fromBase64(move.deal) };
  if ('more' in move) return { secondHalf: true };
  return { reveal: fromBase64(move.reveal) };
}

const moveToWire = (move: TnMove): PlayWire => ({ case: 'twentyNine', value: wireValue(move) });

const PHASES: TnPhase[] = [
  'deal',
  'bid',
  'trump',
  'more',
  'double',
  'redouble',
  'play',
  'show',
  'reveal',
  'done',
];
const SEAT_NAMES = ['North', 'East', 'South', 'West'];

/** A completed trick shows a moment, then goes to its winner (both apps animate it in this time). */
export function tnTrickMs(pace: TurnPace): number {
  return pace.step + pace.read * 2.5;
}

/** Four cards each going round the table (both apps animate it in this time). */
export function tnDealMs(pace: TurnPace): number {
  return pace.step * 3;
}

/** The trumps turning face up. */
export function tnShowMs(pace: TurnPace): number {
  return pace.read * 3;
}

const isSeat = (v: unknown) => Number.isInteger(v) && (v as number) >= -1 && (v as number) < SEATS;
const cardList = (raw: unknown): TnCard[] | null =>
  Array.isArray(raw) &&
  raw.every(
    (c: TnCard) =>
      typeof c === 'object' && c !== null && Number.isInteger(c.p) && Number.isInteger(c.card),
  )
    ? raw.map((c: TnCard) => ({ p: c.p, card: c.card }))
    : null;
const playList = (raw: unknown): TnPlay[] | null =>
  Array.isArray(raw) &&
  raw.every(
    (c: TnPlay) =>
      typeof c === 'object' &&
      c !== null &&
      isSeat(c.seat) &&
      Number.isInteger(c.card) &&
      Number.isInteger(c.p),
  )
    ? raw.map((c: TnPlay) => ({ seat: c.seat, card: c.card, p: c.p }))
    : null;

function normalizeSettings(raw: unknown): TnSettings {
  const target = (raw as Partial<TnSettings> | null)?.target;
  return { target: TN_TARGETS.includes(target as 2 | 4 | 6) ? target! : 6 };
}

export const TWENTY_NINE: TurnRules<TnState, TnMove, TnSettings> = {
  id: 'twenty-nine',
  wireType: GameType.TWENTY_NINE,
  minPlayers: 4,
  maxPlayers: 4,
  dice: false,
  levels: true,
  turnMs: null,
  defaultSettings: { target: 6 },
  normalizeSettings,
  settingsToWire: (settings) => ({ case: 'twentyNine', value: { target: settings.target } }),
  settingsFromWire: (create) =>
    normalizeSettings(
      create.settings.case === 'twentyNine' ? { target: create.settings.value.target || 6 } : {},
    ),
  setup,
  soloSetup(state, random) {
    const { rng, deck } = soloDeal(random.int(0x7fffffff) + 1);
    return newRound({ ...state, rng }, deck);
  },
  legal,
  isLegal,
  apply,
  skip: (state) => state,
  leave: (state, seat) => {
    if (state.ranks || state.left[seat]) return state;
    const next: TnState = {
      ...state,
      left: state.left.map((l, i) => l || i === seat),
      leftOrder: [...state.leftOrder, seat],
      phase: 'done',
    };
    // 29 needs all four: the game ends, and the leaver's partnership loses.
    return { ...next, ranks: teamPlaces(next, 1 - tnTeam(seat)) };
  },
  bot: (state, level, random) => chooseTnMove(state, level, random, legal(state)),
  moveToWire,
  moveFromWire: (wire) => {
    if (wire.play.case !== 'twentyNine') return null;
    const v = wire.play.value;
    if (v.bid > 0) return { bid: v.bid };
    if (v.pass) return { bid: 0 };
    if (v.trumpCommitment.length > 0) return { hide: toBase64(v.trumpCommitment) };
    if (v.trump > 0) return { show: v.trump - 1, nonce: toBase64(v.trumpNonce) };
    if (v.doubling > 0) return { double: v.doubling === 1 };
    if (v.ask) return { ask: true };
    const cards = cardsFromWire(v.positions, v.cards, v.nonces);
    if (v.pair) return { pair: true, proof: cards };
    if (cards.length === 1) {
      const card = cards[0]!;
      return { play: card.p, card: card.card, nonce: card.nonce };
    }
    if (v.commitments.length > 0) return { deal: toBase64(v.commitments) };
    if (v.secondHalf) return { more: true };
    if (v.reveal.length > 0) return { reveal: toBase64(v.reveal) };
    return null;
  },
  sameMove: (a, b) => JSON.stringify(a) === JSON.stringify(b),
  canonical: (s) =>
    [
      s.round,
      s.dealer,
      s.phase,
      s.current,
      s.turns,
      s.hands.map((h) => h.map((c) => `${c.p}.${c.card}`).join(',')).join(';'),
      s.stock.map((h) => h.map((c) => `${c.p}.${c.card}`).join(',')).join(';'),
      s.bids.join(','),
      s.bid,
      s.bidder,
      s.trump,
      s.shown ? 1 : 0,
      s.shownAt,
      s.asker,
      s.mustTrump,
      s.hide,
      s.doubled,
      s.pair,
      s.target,
      s.trick.map((p) => `${p.seat}.${p.card}`).join(','),
      s.played.map((p) => `${p.seat}.${p.card}`).join(','),
      s.winners.join(','),
      s.points.join(','),
      s.asks.map((a) => `${a.seat}.${a.at}`).join(','),
      s.scores.join(','),
      s.commits,
      s.dealSalt,
      s.badDeal ? 1 : 0,
      s.left.map(Number).join(''),
      s.ranks?.join(',') ?? '-',
    ].join('|'),
  restore(raw) {
    const core = restoreCore(raw, SEATS, SEATS);
    if (!core) return null;
    const s = raw as Partial<TnState>;
    if (!PHASES.includes(s.phase as TnPhase)) return null;
    const ints = (v: unknown, n: number) =>
      Array.isArray(v) && v.length === n && v.every(Number.isInteger) ? [...(v as number[])] : null;
    const hands = Array.isArray(s.hands) && s.hands.length === SEATS ? s.hands.map(cardList) : null;
    const stock = Array.isArray(s.stock) && s.stock.length === SEATS ? s.stock.map(cardList) : null;
    const bids = ints(s.bids, SEATS);
    const points = ints(s.points, 2);
    const scores = ints(s.scores, 2);
    const trick = playList(s.trick);
    const played = playList(s.played);
    if (!hands || hands.some((h) => !h) || !stock || stock.some((h) => !h)) return null;
    if (!bids || !points || !scores || !trick || !played) return null;
    const scalars = [s.round, s.dealer, s.bid, s.trump, s.shownAt, s.doubled, s.target, s.leader];
    if (!scalars.every(Number.isInteger)) return null;
    if (![s.bidder, s.asker, s.mustTrump, s.pair].every(isSeat)) return null;
    const winners = Array.isArray(s.winners) ? s.winners.filter((w) => isSeat(w) && w >= 0) : [];
    const asks = Array.isArray(s.asks)
      ? s.asks.filter((a) => isSeat(a?.seat) && Number.isInteger(a?.at))
      : [];
    const last = s.lastTrick ? playList(s.lastTrick.plays) : null;
    return {
      ...core,
      round: s.round!,
      dealer: s.dealer!,
      phase: s.phase as TnPhase,
      hands: hands as TnCard[][],
      stock: stock as TnCard[][],
      bids,
      bid: s.bid!,
      bidder: s.bidder!,
      trump: s.trump!,
      shown: s.shown === true,
      shownAt: s.shownAt!,
      asker: s.asker!,
      mustTrump: s.mustTrump!,
      hide: typeof s.hide === 'string' ? s.hide : '',
      doubled: s.doubled!,
      pair: s.pair!,
      pairCards: Array.isArray(s.pairCards) ? s.pairCards.filter(isTnCard) : [],
      target: s.target!,
      trick,
      leader: s.leader!,
      lastTrick:
        last && s.lastTrick && isSeat(s.lastTrick.winner)
          ? { plays: last, winner: s.lastTrick.winner }
          : null,
      played,
      winners,
      points,
      asks: asks.map((a) => ({ seat: a.seat, at: a.at })),
      scores,
      history: Array.isArray(s.history) ? s.history : [],
      commits: typeof s.commits === 'string' ? s.commits : '',
      dealSalt: typeof s.dealSalt === 'string' ? s.dealSalt : '',
      dealerCommits: Array.isArray(s.dealerCommits) ? s.dealerCommits.map(String) : fours(() => ''),
      badDeal: s.badDeal === true,
      rng: Number.isInteger(s.rng) ? s.rng! : 1,
      settings: normalizeSettings(s.settings),
    };
  },
  sideName: (_state, seat) => SEAT_NAMES[seat] ?? `Seat ${seat + 1}`,
  rulesText: (settings) => [
    'Four players in two partnerships: partners sit opposite. 32 cards: 7 up to ace in each suit.',
    'Each suit ranks J (high), 9, A, 10, K, Q, 8, 7. Card points: jack 3, nine 2, ace 1, ten 1, the rest 0: 28 in all.',
    'Everyone gets four cards and bids for the points their side will take, 16 to 28, or passes. If the other three pass, the dealer must bid 16.',
    'The high bidder picks a trump suit in secret; then four more cards each. The opponents may double, and the bidder redouble.',
    'Follow the suit led if you can. If you can’t, you may ask to see the trumps; then you must play a trump if you have one. Trumps count from that trick on; before that the highest card of the suit led wins.',
    'Pair: once the trumps are shown, the king and queen of trumps in one hand, shown after your side takes a trick, lower your side’s bid by 4 (not below 16) or raise the other side’s by 4 (up to 28).',
    `Make the bid: your side wins a game point (doubled 2, redoubled 4); fall short: it loses one. A round where the trumps are never shown doesn’t count. First side to +${settings.target} wins; a side at −${settings.target} loses.`,
    'No clock: games with friends are played at your own pace. If a game waits 15 minutes for someone who is away, they are out.',
  ],
  team: tnTeam,
  resultDetail: (state) => {
    // The winning side's game points first (North and South first in a draw).
    const first = state.ranks && state.ranks[1] === 1 && state.ranks[0] !== 1 ? 1 : 0;
    const rounds = state.history.length;
    return `Game points ${signed(state.scores[first]!)} to ${signed(state.scores[1 - first]!)} · ${rounds} ${rounds === 1 ? 'round' : 'rounds'}`;
  },
  stepMs: (step, pace) => {
    if (step.kind === 'leave') return pace.read;
    const { before, state } = step;
    const closes =
      before.phase === 'play' &&
      before.trick.length === SEATS - 1 &&
      !!step.move &&
      'play' in step.move;
    const dealt =
      (state.phase === 'bid' && (before.phase === 'deal' || before.round !== state.round)) ||
      (state.phase === 'double' && (before.phase === 'more' || before.phase === 'trump'));
    const shown = !before.shown && state.shown;
    return (
      (closes ? tnTrickMs(pace) : pace.step * 1.25) +
      (dealt ? tnDealMs(pace) : 0) +
      (shown ? tnShowMs(pace) : 0)
    );
  },
  note: (state, you, name) => {
    const who = (seat: number) => (seat === you ? 'You' : name(seat));
    switch (state.phase) {
      case 'deal':
        return state.dealer === you ? 'You are dealing…' : `${who(state.dealer)} is dealing…`;
      case 'more':
        return state.dealer === you
          ? 'You are dealing four more cards each…'
          : `${who(state.dealer)} deals four more cards each…`;
      case 'trump':
        return state.bidder === you
          ? 'Pick the trump suit: only you will see it'
          : `${who(state.bidder)} is picking the trumps…`;
      case 'double':
        return state.current === you
          ? `Double ${who(state.bidder)}’s bid of ${state.bid}?`
          : `${who(state.current)} may double…`;
      case 'redouble':
        return state.current === you ? 'Doubled! Redouble?' : `${who(state.bidder)} may redouble…`;
      case 'show':
        return state.bidder === you
          ? 'Showing the trumps…'
          : `${who(state.bidder)} shows the trumps…`;
      case 'reveal':
        return 'The dealer shows the deal so everyone can check it…';
      case 'bid':
        if (state.current !== you) return null;
        if (tnForcedBid(state)) return 'Everyone passed: you must bid';
        return state.bid > 0 ? `Bid more than ${state.bid}, or pass` : 'Bid 16 or more, or pass';
      case 'play':
        return state.mustTrump === you && state.current === you
          ? 'You asked: play a trump if you have one'
          : null;
      default:
        return null;
    }
  },
  hidden: {
    seatData: tnSeatData,
    setupNet(_seats, settings, first, net: NetSetup) {
      return {
        ...setup(SEATS, settings, first),
        dealerCommits: net.seatData.map((d) => toBase64(d)),
      };
    },
    isLegalNet,
    applyNet,
    personalize,
    prove,
    dealer: (state) =>
      state.phase === 'deal' || state.phase === 'more' || state.phase === 'reveal'
        ? state.dealer
        : state.phase === 'show'
          ? state.bidder
          : null,
    deal(state, seat, knows, step) {
      if (state.phase === 'show') {
        const suit = hiddenTrump(state, knows);
        const nonce = trumpNonce(step.sha256, knows.seed!, state.round);
        return { move: { show: suit, nonce: toBase64(nonce) }, hands: [] };
      }
      const secret = tnDealerSecret(step.sha256, knows.seed!, dealIndex(state.round));
      if (state.phase === 'reveal') return { move: { reveal: toBase64(secret) }, hands: [] };
      const others = [0, 1, 2, 3].filter((s) => s !== seat && !state.left[s]);
      if (state.phase === 'more') {
        const deal = tnDealFrom(
          step.sha256,
          secret,
          fromBase64(state.dealSalt),
          step.gameId,
          state.round,
        );
        return {
          move: { more: true },
          hands: others.map((s) => ({
            seat: s,
            round: dealRound(state.round, 1),
            data: handData(deal, s, 1),
          })),
        };
      }
      const deal = tnDealFrom(step.sha256, secret, step.saltFor(seat), step.gameId, state.round);
      return {
        move: { deal: toBase64(deal.commitments) },
        hands: others.map((s) => ({
          seat: s,
          round: dealRound(state.round, 0),
          data: handData(deal, s, 0),
        })),
      };
    },
  },
};

function signed(v: number): string {
  return v > 0 ? `+${v}` : v < 0 ? `−${-v}` : '0';
}
