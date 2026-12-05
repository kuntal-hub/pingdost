import { describe, expect, it } from 'vitest';

import {
  chooseTicTacToeMove,
  TIC_TAC_TOE,
  ticTacToeMark,
  ticTacToeRoundLabel,
  type TicTacToeState,
} from './rules';
import { seededRandom, type Random } from '../core/random';
import type { BotLevel } from '../core/types';

const ONE = { rounds: 1 };
const play = (state: TicTacToeState, ...cells: number[]) =>
  cells.reduce((s, cell) => TIC_TAC_TOE.apply(s, { cell }), state);
const NEXT = { cell: 0, next: true } as const;

function match(a: BotLevel, b: BotLevel, first: number, random: Random): number[] {
  let state = TIC_TAC_TOE.setup(2, ONE, first);
  const levels = [a, b];
  while (!state.ranks)
    state = TIC_TAC_TOE.apply(state, chooseTicTacToeMove(state, levels[state.current]!, random));
  return state.ranks;
}

/** Wins, draws and losses for seat 0 over `games` games, each side starting half the time. */
function tally(a: BotLevel, b: BotLevel, games: number, seed: number) {
  const random = seededRandom(seed);
  const out = { won: 0, drawn: 0, lost: 0 };
  for (let i = 0; i < games; i++) {
    const [mine, theirs] = match(a, b, i % 2, random) as [number, number];
    if (mine === theirs) out.drawn++;
    else if (mine === 1) out.won++;
    else out.lost++;
  }
  return out;
}

describe('Tic-Tac-Toe', () => {
  it('plays marks in turn, X first', () => {
    const state = play(TIC_TAC_TOE.setup(2, ONE, 1), 4);
    expect(state.cells[4]).toBe(1);
    expect(ticTacToeMark(state, 1)).toBe('X');
    expect(ticTacToeMark(state, 0)).toBe('O');
    expect(state.current).toBe(0);
    expect(TIC_TAC_TOE.isLegal(state, { cell: 4 })).toBe(false);
    expect(TIC_TAC_TOE.legal(state)).toHaveLength(8);
  });

  it('ends on three in a row and on a full board', () => {
    const won = play(TIC_TAC_TOE.setup(2, ONE, 0), 0, 3, 1, 4, 2);
    expect(won.ranks).toEqual([1, 2]);
    expect(won.line).toEqual([0, 1, 2]);
    expect(TIC_TAC_TOE.legal(won)).toEqual([]);
    // X O X / X O O / O X X
    const drawn = play(TIC_TAC_TOE.setup(2, ONE, 0), 0, 1, 2, 4, 3, 5, 7, 6, 8);
    expect(drawn.ranks).toEqual([1, 1]);
    expect(drawn.line).toBeNull();
  });

  it('gives the game to the one who stays', () => {
    const state = TIC_TAC_TOE.leave(play(TIC_TAC_TOE.setup(2, ONE, 0), 4), 0);
    expect(state.ranks).toEqual([2, 1]);
  });

  it('restores a saved state and rejects a broken one', () => {
    const state = play(TIC_TAC_TOE.setup(2, ONE, 0), 0, 3, 1, 4, 2);
    expect(TIC_TAC_TOE.restore(JSON.parse(JSON.stringify(state)))).toEqual(state);
    expect(TIC_TAC_TOE.restore({ ...state, cells: [1, 2] })).toBeNull();
  });

  it('plays a match in rounds: starters take turns, the board waits, most wins takes it', () => {
    let state = TIC_TAC_TOE.setup(2, { rounds: 3 }, 0);
    expect(ticTacToeRoundLabel(state)).toBe('Round 1 of 3');
    // Round 1: X (seat 0) takes the top row.
    state = play(state, 0, 3, 1, 4, 2);
    expect(state.ranks).toBeNull();
    expect(state.roundOver).toBe(true);
    expect(state.wins).toEqual([1, 0]);
    expect(state.line).toEqual([0, 1, 2]);
    // Seat 1 starts round 2; until it does, only "next round" is legal.
    expect(state.current).toBe(1);
    expect(TIC_TAC_TOE.legal(state)).toEqual([NEXT]);
    expect(TIC_TAC_TOE.isLegal(state, { cell: 5 })).toBe(false);
    expect(TIC_TAC_TOE.note!(state, 0, () => 'O')).toBe('You won round 1: O starts round 2');
    expect(chooseTicTacToeMove(state, 'hard', seededRandom(1))).toEqual(NEXT);
    state = TIC_TAC_TOE.apply(state, NEXT);
    expect(state.round).toBe(2);
    expect(state.cells.every((v) => v === -1)).toBe(true);
    expect(state.line).toBeNull();
    expect(TIC_TAC_TOE.isLegal(state, NEXT)).toBe(false);
    // Round 2 is drawn; marks stay: seat 1 still plays O although it moved first.
    // O X O / O X X / X O O
    state = play(state, 0, 1, 3, 4, 2, 5, 7, 6, 8);
    expect(ticTacToeMark(state, 1)).toBe('O');
    expect(state.wins).toEqual([1, 0]);
    expect(state.roundOver).toBe(true);
    expect(state.current).toBe(0);
    // Round 3: seat 1 wins the left column, 1–1 overall: a drawn match.
    state = play(TIC_TAC_TOE.apply(state, NEXT), 1, 0, 2, 3, 4, 6);
    expect(state.wins).toEqual([1, 1]);
    expect(state.ranks).toEqual([1, 1]);
    expect(TIC_TAC_TOE.resultDetail!(state)).toBe('1 round to 1');
    // Saved mid-match, it comes back the same.
    const mid = play(TIC_TAC_TOE.setup(2, { rounds: 5 }, 1), 4, 0);
    expect(TIC_TAC_TOE.restore(JSON.parse(JSON.stringify(mid)))).toEqual(mid);
  });

  it('ends the match early once the leader cannot be caught', () => {
    let state = TIC_TAC_TOE.setup(2, { rounds: 3 }, 0);
    state = play(state, 0, 3, 1, 4, 2); // seat 0 wins round 1
    state = play(TIC_TAC_TOE.apply(state, NEXT), 3, 0, 4, 1, 6, 2); // seat 0 wins round 2
    expect(state.wins).toEqual([2, 0]);
    expect(state.ranks).toEqual([1, 2]);
    expect(state.roundOver).toBe(false);
  });

  it('wires the rounds and the next-round move; a game from before rounds is one round', () => {
    expect(TIC_TAC_TOE.settingsToWire({ rounds: 7 })).toEqual({
      case: 'ticTacToe',
      value: { rounds: 7 },
    });
    // New setups without a valid choice get the default 3; restored old games stay one round.
    expect(TIC_TAC_TOE.normalizeSettings({})).toEqual({ rounds: 3 });
    expect(TIC_TAC_TOE.normalizeSettings({ rounds: 4 })).toEqual({ rounds: 3 });
    expect(TIC_TAC_TOE.moveToWire(NEXT)).toEqual({ case: 'ticTacToe', value: { nextRound: true } });
    expect(TIC_TAC_TOE.sameMove(NEXT, { cell: 0 })).toBe(false);
    // One round hashes as before, so games already running keep their hashes.
    const single = play(TIC_TAC_TOE.setup(2, ONE, 0), 4);
    expect(TIC_TAC_TOE.canonical(single)).toBe('1|1|0|-1,-1,-1,-1,0,-1,-1,-1,-1|00|-');
    const saved = { ...single } as Partial<TicTacToeState>;
    delete saved.round;
    delete saved.wins;
    delete saved.roundOver;
    expect(TIC_TAC_TOE.restore({ ...saved, settings: {} })).toEqual(single);
  });

  it('computer players: Medium blocks, Hard never loses, the levels are ordered', () => {
    // O to move must block X's top row.
    const threat = play(TIC_TAC_TOE.setup(2, ONE, 0), 0, 4, 1);
    expect(chooseTicTacToeMove(threat, 'medium', seededRandom(1))).toEqual({ cell: 2 });
    expect(tally('hard', 'medium', 200, 2).lost).toBe(0);
    expect(tally('hard', 'easy', 200, 3).lost).toBe(0);
    const mediumEasy = tally('medium', 'easy', 400, 4);
    expect(mediumEasy.won).toBeGreaterThan(mediumEasy.lost * 2);
  }, 60_000);
});
