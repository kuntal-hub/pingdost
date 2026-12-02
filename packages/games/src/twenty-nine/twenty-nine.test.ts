import { createHash } from 'node:crypto';

import { describe, expect, it } from 'vitest';

import { create, decodeGame, encodeGame, GameSchema } from '@pingdost/protocol';

import { TN_DECK, TN_TOTAL, tnPoints, tnPower, tnTrickWinner, type TnPlay } from './cards';
import { tnRoundLine, tnSeatLine } from './labels';
import {
  tnDealFrom,
  tnDealerSecret,
  tnFindRevoke,
  tnSeatData,
  TWENTY_NINE,
  type TnMove,
  type TnState,
} from './rules';
import { seededRandom } from '../core/random';
import { forfeitTurn, type Knowledge } from '../core/turn';
import type { BotLevel } from '../core/types';

const sha256 = (data: Uint8Array) => new Uint8Array(createHash('sha256').update(data).digest());
const rules = TWENTY_NINE;
// Cards: suit × 13 + the 52-card rank (7 = 5, 8 = 6, 9 = 7, 10 = 8, J = 9, Q = 10, K = 11, A = 12).
const [R7, R8, R9, R10, RJ, RQ, RK, RA] = [5, 6, 7, 8, 9, 10, 11, 12];
const S = (r: number) => r;
const H = (r: number) => 13 + r;
const D = (r: number) => 26 + r;
const C = (r: number) => 39 + r;
const HEARTS = 1;

/** A round in play: each seat's cards, hearts as trumps (hidden unless `shown`), North bid 16. */
function playing(hands: number[][], extra: Partial<TnState> = {}): TnState {
  const base = rules.setup(4, { target: 6 }, 3);
  return {
    ...base,
    phase: 'play',
    hands: hands.map((h, s) => h.map((card, i) => ({ p: s * 8 + i, card }))),
    bids: [16, -1, -1, -1],
    bid: 16,
    bidder: 0,
    target: 16,
    trump: HEARTS,
    current: 0,
    leader: 0,
    ...extra,
  };
}

function playCard(state: TnState, card: number): TnState {
  const held = state.hands[state.current]!.find((c) => c.card === card);
  if (!held) throw new Error(`seat ${state.current} doesn't hold ${card}`);
  const next = rules.apply(state, { play: held.p, card });
  if (next === state) throw new Error(`seat ${state.current} may not play ${card}`);
  return next;
}

const plays = (state: TnState) => rules.legal(state).flatMap((m) => ('play' in m ? [m.card] : []));

function playOut(levels: BotLevel[], seed: number, target = 4): TnState {
  const random = seededRandom(seed);
  let state = rules.soloSetup!(rules.setup(4, { target }, seed % 4), random);
  for (let i = 0; i < 20_000 && !state.ranks; i++) {
    const next = rules.apply(state, rules.bot(state, levels[state.current]!, random) as TnMove);
    expect(next).not.toBe(state);
    state = next;
  }
  return state;
}

describe('29 rules', () => {
  it('has 32 cards worth 28 points, ranked J 9 A 10 K Q 8 7', () => {
    expect(new Set(TN_DECK).size).toBe(32);
    expect(TN_DECK.reduce((sum, c) => sum + tnPoints(c), 0)).toBe(TN_TOTAL);
    const order = [RJ, R9, RA, R10, RK, RQ, R8, R7].map((r) => tnPower(S(r)));
    expect([...order].sort((a, b) => b - a)).toEqual(order);
    expect([RJ, R9, RA, R10, RK].map((r) => tnPoints(D(r)))).toEqual([3, 2, 1, 1, 0]);
  });

  it('takes the trick with the highest of the suit led, or the highest trump once shown', () => {
    const trick: TnPlay[] = [
      { seat: 0, card: S(RA), p: 0 },
      { seat: 1, card: S(R9), p: 1 },
      { seat: 2, card: H(R7), p: 2 },
      { seat: 3, card: S(R10), p: 3 },
    ];
    expect(tnTrickWinner(trick, -1)).toBe(1);
    expect(tnTrickWinner(trick, HEARTS)).toBe(2);
  });

  it('runs the auction: bids go up, a pass is final, the dealer must bid if all pass', () => {
    let state = rules.soloSetup!(rules.setup(4, { target: 6 }, 0), seededRandom(1));
    expect(state.phase).toBe('bid');
    expect(state.current).toBe(1);
    expect(state.hands.every((h) => h.length === 4)).toBe(true);
    for (const bid of [16, 17, 0, 0, 18, 0]) state = rules.apply(state, { bid });
    expect(state.phase).toBe('trump');
    expect([state.bidder, state.bid, state.current]).toEqual([1, 18, 1]);

    let forced = rules.soloSetup!(rules.setup(4, { target: 6 }, 2), seededRandom(2));
    for (let i = 0; i < 3; i++) forced = rules.apply(forced, { bid: 0 });
    expect(forced.current).toBe(2);
    expect(rules.legal(forced)).not.toContainEqual({ bid: 0 });
    expect(rules.isLegal(forced, { bid: 0 })).toBe(false);
    forced = rules.apply(forced, { bid: 16 });
    expect([forced.phase, forced.bidder]).toEqual(['trump', 2]);
  });

  it('deals four more cards after the trumps, then offers the double and redouble', () => {
    let state = rules.soloSetup!(rules.setup(4, { target: 6 }, 0), seededRandom(3));
    for (const bid of [16, 0, 0, 0]) state = rules.apply(state, { bid });
    state = rules.apply(state, { trump: 2 });
    expect(state.hands.every((h) => h.length === 8)).toBe(true);
    expect(new Set(state.hands.flat().map((c) => c.card)).size).toBe(32);
    expect([state.phase, state.current]).toEqual(['double', 2]);
    state = rules.apply(state, { double: false });
    expect([state.phase, state.current]).toEqual(['double', 0]);
    state = rules.apply(state, { double: true });
    expect([state.phase, state.current, state.doubled]).toEqual(['redouble', 1, 2]);
    state = rules.apply(state, { double: true });
    expect([state.phase, state.current, state.doubled]).toEqual(['play', 1, 4]);
  });

  it('counts trumps only once shown: an earlier trump in that trick counts too', () => {
    const hands = [
      [S(R9), D(R7)],
      [S(R7), D(R8)],
      [H(R7), C(R7)],
      [S(R8), D(RA)],
    ];
    // Nobody asks: the heart is a discard and the nine of spades wins (2 points).
    let state = playing(hands);
    state = playCard(state, S(R9));
    expect(plays(state)).toEqual([S(R7)]);
    state = playCard(state, S(R7));
    expect(rules.legal(state)).toContainEqual({ ask: true });
    state = playCard(state, H(R7));
    state = playCard(state, S(R8));
    expect(state.winners).toEqual([0]);
    expect(state.points).toEqual([2, 0]);

    // West asks after East's heart: shown in this trick, so East's heart takes it.
    const ask = [
      [S(R9), D(R7)],
      [H(R7), D(R8)],
      [S(R7), C(R7)],
      [C(R8), D(RA)],
    ];
    state = playing(ask);
    state = playCard(state, S(R9));
    state = playCard(state, H(R7));
    state = playCard(state, S(R7));
    expect(rules.legal(state)).toContainEqual({ ask: true });
    state = rules.apply(state, { ask: true });
    expect([state.shown, state.shownAt, state.mustTrump]).toEqual([true, 0, 3]);
    // West has no trumps, so any card.
    expect(plays(state)).toEqual([C(R8), D(RA)]);
    state = playCard(state, C(R8));
    expect(state.winners).toEqual([1]);
  });

  it('makes the asker play a trump if it holds one', () => {
    let state = playing([
      [S(R9), D(R7)],
      [H(R8), D(R8)],
      [S(R7), C(R7)],
      [S(R8), D(RA)],
    ]);
    state = playCard(state, S(R9));
    expect(rules.isLegal(state, { ask: true })).toBe(true);
    state = rules.apply(state, { ask: true });
    expect(plays(state)).toEqual([H(R8)]);
    state = playCard(state, H(R8));
    state = playCard(state, S(R7));
    state = playCard(state, S(R8));
    expect(state.winners).toEqual([1]);
    expect(state.points).toEqual([0, 2]);
    // Nobody may ask once the trumps are shown, or while able to follow.
    expect(rules.legal(state)).not.toContainEqual({ ask: true });
  });

  it('a pair moves the bid by 4 once the holder’s side has taken a trick', () => {
    const hands = [
      [H(RK), H(RQ), D(R7)],
      [C(R7), C(R8), D(R8)],
      [S(R7), S(R8), D(R9)],
      [C(RQ), C(RK), D(RA)],
    ];
    const shown = { shown: true, shownAt: 0, bid: 20, target: 20 };
    expect(rules.legal(playing(hands, { ...shown, winners: [] }))).not.toContainEqual({
      pair: true,
    });
    const ours = rules.apply(playing(hands, { ...shown, winners: [2] }), { pair: true });
    expect([ours.target, ours.pair, ours.current]).toEqual([16, 0, 0]);
    expect(rules.legal(ours)).not.toContainEqual({ pair: true });
    // An opponent's pair raises the bid, up to 28.
    const theirs = [hands[1]!, hands[0]!, hands[2]!, hands[3]!];
    const raised = rules.apply(
      playing(theirs, { ...shown, target: 26, winners: [3], current: 1 }),
      { pair: true },
    );
    expect([raised.target, raised.pair]).toEqual([28, 1]);
  });

  it('scores the round: made +1, short −1, doubled 2, redoubled 4; unshown trumps don’t count', () => {
    const last = [[H(RJ)], [H(R7)], [H(R8)], [H(RQ)]];
    const score = (extra: Partial<TnState>) => {
      const state = playing(last, { shown: true, shownAt: 0, points: [14, 10], ...extra });
      return [S(R7), S(R7), S(R7), S(R7)].reduce(
        (s) => playCard(s, s.hands[s.current]![0]!.card),
        state,
      );
    };
    expect(score({}).scores).toEqual([1, 0]);
    expect(score({ doubled: 2 }).scores).toEqual([2, 0]);
    expect(score({ target: 18 }).scores).toEqual([-1, 0]);
    expect(score({ target: 18, doubled: 4 }).scores).toEqual([-4, 0]);
    const unshown = score({ shown: false, shownAt: -1 });
    expect(unshown.scores).toEqual([0, 0]);
    expect(unshown.history[0]!.result).toBe(0);
    // The next round is dealt by the next seat.
    expect([unshown.round, unshown.dealer, unshown.phase]).toEqual([1, 0, 'bid']);
    // Reaching the target ends the game: partners share the place.
    const won = score({ scores: [5, -3] });
    expect(won.ranks).toEqual([1, 3, 1, 3]);
    expect(tnRoundLine(won.history[0]!, 1, (s) => `Seat ${s}`)).toBe(
      'Seat 0 bid 16 and took 17: Their side +1',
    );
  });

  it('labels the seats: bids in the auction, the bid won, partners', () => {
    const state = playing([[], [], [], []], { doubled: 2, bid: 18, target: 18 });
    expect(tnSeatLine(state, 0, 2)).toBe('Bid 18 ×2');
    expect(tnSeatLine(state, 2, 0)).toBe('Partner');
    expect(tnSeatLine({ ...state, phase: 'bid', bids: [0, -1, 17, 0] }, 1, 0)).toBe('Pass');
  });

  it('ends the game when a player leaves: their side loses', () => {
    const state = rules.soloSetup!(rules.setup(4, { target: 6 }, 0), seededRandom(4));
    expect(rules.leave(state, 1).ranks).toEqual([1, 4, 1, 3]);
    expect(forfeitTurn(rules, state, 0).ranks).toEqual([4, 1, 3, 1]);
  });

  it('plays whole solo games and restores them', () => {
    const state = playOut(['medium', 'easy', 'medium', 'easy'], 5);
    expect(state.ranks).not.toBeNull();
    expect(state.history.length).toBeGreaterThan(1);
    for (const round of state.history) {
      expect(round.points[0]! + round.points[1]!).toBe(TN_TOTAL);
      expect(round.bid).toBeGreaterThanOrEqual(16);
    }
    expect(rules.restore(JSON.parse(JSON.stringify(state)))).toEqual(state);
    expect(Math.max(...state.scores.map(Math.abs))).toBeGreaterThanOrEqual(4);
  });

  it('Medium beats Easy, and Hard holds its own against Medium', () => {
    let medium = 0;
    for (let g = 0; g < 10; g++) {
      if (playOut(['medium', 'easy', 'medium', 'easy'], 100 + g).ranks![0] === 1) medium++;
    }
    expect(medium).toBeGreaterThanOrEqual(8);
    let hard = 0;
    for (let g = 0; g < 6; g++) {
      if (playOut(['hard', 'medium', 'hard', 'medium'], 200 + g, 2).ranks![0] === 1) hard++;
    }
    expect(hard).toBeGreaterThanOrEqual(3);
  }, 120_000);

  it('round-trips every move through the wire', () => {
    const moves: TnMove[] = [
      { bid: 17 },
      { bid: 0 },
      { hide: 'AAECAwQFBgcICQoLDA0ODw==' },
      { show: 3, nonce: 'AAECAwQFBgcICQoLDA0ODw==' },
      { double: true },
      { double: false },
      { ask: true },
      {
        pair: true,
        proof: [
          { p: 3, card: H(RK), nonce: 'AAECAwQFBgcICQoLDA0ODw==' },
          { p: 20, card: H(RQ), nonce: 'EBESExQVFhcYGRobHB0eHw==' },
        ],
      },
      { play: 12, card: C(RJ), nonce: 'AAECAwQFBgcICQoLDA0ODw==' },
      { deal: 'AAECAwQFBgcICQoLDA0ODw==' },
      { more: true },
      { reveal: 'AAECAwQFBgcICQoLDA0ODw==' },
    ];
    const travel = (move: TnMove) => {
      const game = create(GameSchema, {
        gameId: new Uint8Array(16).fill(1),
        event: {
          case: 'move',
          value: {
            salt: new Uint8Array(16),
            stateHash: new Uint8Array(8),
            play: rules.moveToWire(move),
          },
        },
      });
      const back = decodeGame(encodeGame(game));
      if (back.event.case !== 'move') throw new Error('not a move');
      return rules.moveFromWire(back.event.value);
    };
    for (const move of moves) expect(travel(move)).toEqual(move);
    // A trump choice never travels as the suit itself (`prove` sends its commitment).
    expect(rules.moveToWire({ trump: 2 })).toEqual({ case: 'twentyNine', value: {} });
    expect(travel({ trump: 2 })).toBeNull();
  });
});

describe('29 with friends (ADR 0055)', () => {
  const gameId = new Uint8Array(16).fill(5);
  const salt = new Uint8Array(16).fill(3);
  const seed = (n: number) => new Uint8Array(32).fill(n);
  const step = { sha256, gameId, saltFor: () => salt };

  it('deals 32 different cards the same way every time, from the secret and the salt', () => {
    const secret = tnDealerSecret(sha256, seed(7), 0);
    const a = tnDealFrom(sha256, secret, salt, gameId, 0);
    expect([...a.deck].sort((x, y) => x - y)).toEqual([...TN_DECK].sort((x, y) => x - y));
    expect(tnDealFrom(sha256, secret, salt, gameId, 0).deck).toEqual(a.deck);
    expect(tnDealFrom(sha256, secret, new Uint8Array(16), gameId, 0).deck).not.toEqual(a.deck);
    expect(a.commitments).toHaveLength(32 * 16);
    expect(tnSeatData(seed(7), sha256)).toHaveLength(16 * 16);
  });

  it('deals in two halves, hides the trumps until asked, and checks every step', () => {
    const net = {
      sha256,
      gameId,
      seatData: [1, 2, 3, 4].map((n) => tnSeatData(seed(n), sha256)),
      salts: [],
      startSalt: new Uint8Array(16),
      host: 0,
    };
    const hidden = rules.hidden!;
    // Private deals, by the seat they went to.
    const deals: (Knowledge['deals'][number] & { seat: number })[] = [];
    const knows = (seat: number): Knowledge => ({
      sha256,
      gameId,
      seed: seed(seat + 1),
      deals: deals.filter((d) => d.seat === seat),
    });
    const send = (hands: { seat: number; round: number; data: Uint8Array }[], from: number) => {
      for (const h of hands) deals.push({ ...h, from });
    };
    let state = hidden.setupNet(4, { target: 6 }, 0, net);
    expect([state.phase, state.current, hidden.dealer!(state)]).toEqual(['deal', 0, 0]);

    // The first four cards each.
    const first = hidden.deal!(state, 0, knows(0), step);
    expect(first.hands.map((h) => h.seat)).toEqual([1, 2, 3]);
    send(first.hands, 0);
    state = hidden.applyNet(state, first.move, step);
    expect(state.phase).toBe('bid');
    expect(state.hands.every((h) => h.length === 4 && h.every((c) => c.card === -1))).toBe(true);
    const view2 = hidden.personalize(state, 2, knows(2));
    expect(view2.hands[2]!.every((c) => c.card >= 0)).toBe(true);
    expect(view2.hands[1]!.every((c) => c.card === -1)).toBe(true);
    // The dealer sees only its first four too.
    expect(hidden.personalize(state, 0, knows(0)).hands[0]!.map((c) => c.card >= 0)).toEqual([
      true,
      true,
      true,
      true,
    ]);

    // East bids 16 and the rest pass; East hides hearts.
    for (const bid of [16, 0, 0, 0]) state = hidden.applyNet(state, { bid }, step);
    expect([state.phase, state.bidder]).toEqual(['trump', 1]);
    const hide = hidden.prove(state, { trump: HEARTS }, 1, knows(1));
    expect('hide' in hide).toBe(true);
    expect(JSON.stringify(hide)).not.toContain('trump');
    state = hidden.applyNet(state, hide, step);
    expect([state.phase, state.current, state.trump]).toEqual(['more', 0, -1]);
    expect(hidden.personalize(state, 1, knows(1)).trump).toBe(HEARTS);
    expect(hidden.personalize(state, 2, knows(2)).trump).toBe(-1);

    // The other four.
    const more = hidden.deal!(state, 0, knows(0), step);
    expect(more.move).toEqual({ more: true });
    send(more.hands, 0);
    state = hidden.applyNet(state, more.move, step);
    expect(state.hands.every((h) => h.length === 8)).toBe(true);
    expect(hidden.personalize(state, 3, knows(3)).hands[3]!.every((c) => c.card >= 0)).toBe(true);
    state = hidden.applyNet(state, { double: false }, step);
    state = hidden.applyNet(state, { double: false }, step);
    expect([state.phase, state.current]).toEqual(['play', 1]);

    // East leads a proved card; a forged one fails its commitment.
    const view1 = hidden.personalize(state, 1, knows(1));
    const lead = rules.legal(view1).find((m) => 'play' in m) as { play: number; card: number };
    const proved = hidden.prove(state, lead, 1, knows(1));
    expect(hidden.isLegalNet(state, { ...lead, nonce: 'AAAAAAAAAAAAAAAAAAAAAA==' }, step)).toBe(
      false,
    );
    expect(hidden.isLegalNet(state, proved, step)).toBe(true);
    state = hidden.applyNet(state, proved, step);

    // South asks; East's app shows the trumps; a different suit is refused.
    state = hidden.applyNet(state, { ask: true }, step);
    expect([state.phase, state.current, hidden.dealer!(state)]).toEqual(['show', 1, 1]);
    const show = hidden.deal!(state, 1, knows(1), step).move as { show: number; nonce: string };
    expect(show.show).toBe(HEARTS);
    expect(hidden.isLegalNet(state, { ...show, show: 2 }, step)).toBe(false);
    state = hidden.applyNet(state, show, step);
    expect([state.phase, state.shown, state.trump, state.current, state.mustTrump]).toEqual([
      'play',
      true,
      HEARTS,
      2,
      2,
    ]);

    // A wrong dealer secret at the end is refused; the real one passes.
    const end = { ...state, phase: 'reveal' as const, current: 0 };
    expect(hidden.isLegalNet(end, { reveal: 'AAAA' }, step)).toBe(false);
    expect(hidden.isLegalNet(end, hidden.deal!(end, 0, knows(0), step).move, step)).toBe(true);
  });

  it('finds the first broken rule once the deal is shown', () => {
    // Deal in deck order: North S7 S8 SQ SK + D7 D8 DQ DK, East S10 SA S9 SJ + D10 DA D9 DJ,
    // South H7 H8 HQ HK + C7 C8 CQ CK, West H10 HA H9 HJ + C10 CA C9 CJ.
    const deck = [...TN_DECK];
    const round = (played: [number, number][], asks: { seat: number; at: number }[] = []) =>
      tnFindRevoke(deck, {
        ...rules.setup(4, { target: 6 }, 3),
        trump: HEARTS,
        shown: asks.length > 0,
        played: played.map(([seat, card]) => ({ seat, card, p: -1 })),
        asks,
      });
    expect(
      round(
        [
          [0, S(R7)],
          [1, S(R10)],
          [2, H(R7)],
          [3, C(R10)],
        ],
        [{ seat: 2, at: 2 }],
      ),
    ).toBe(-1);
    // East had spades.
    expect(
      round([
        [0, S(R7)],
        [1, D(R10)],
      ]),
    ).toBe(1);
    // East asked while holding spades.
    expect(
      round(
        [
          [0, S(R7)],
          [1, S(R10)],
        ],
        [{ seat: 1, at: 1 }],
      ),
    ).toBe(1);
    // South asked, then didn't trump with hearts in hand.
    expect(
      round(
        [
          [0, S(R7)],
          [1, S(R10)],
          [2, C(R7)],
        ],
        [{ seat: 2, at: 2 }],
      ),
    ).toBe(2);
  });
});
