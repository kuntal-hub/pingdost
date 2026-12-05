// Tic-Tac-Toe (Phase 43): three in a row on 3 by 3. Whoever moves first plays X. Computer
// players: Easy plays mostly at random, Medium looks one move ahead each way (wins, blocks),
// Hard plays perfectly (minimax), so it never loses.
//
// A match is 3, 5, 7 or 9 rounds (the host picks). The players take turns to start a round and
// keep their marks. A finished round's board stays up until the next round's starter clears it
// (the `next` move: a button for people, a short pause for computer players), so everyone sees
// the line. The match ends after the last round, or as soon as the leader can't be caught;
// whoever won more rounds wins it, and equal wins draw. Games from before rounds are one round.
import { GameType } from '@pingdost/protocol';

import type { Random } from '../core/random';
import {
  intArray,
  leaveSeat,
  passTurn,
  placesDraw,
  placesWithWinner,
  restoreCore,
  turnCore,
  type TurnCore,
  type TurnRules,
} from '../core/turn';
import type { BotLevel } from '../core/types';

/** The match lengths the host can pick. */
export const TIC_TAC_TOE_ROUNDS = [3, 5, 7, 9] as const;

export interface TicTacToeSettings {
  /** Rounds in the match (1: a single game, as saved before rounds existed). */
  rounds: number;
}

export interface TicTacToeState extends TurnCore {
  /** Row by row from the top left: −1 empty, else the seat. */
  cells: number[];
  /** The seat that moved first in round 1: it plays X all match. */
  first: number;
  /** The three cells in a row, once someone has them. */
  line: number[] | null;
  /** The round on the board, from 1. */
  round: number;
  /** Rounds won, by seat. */
  wins: number[];
  /** The round on the board is over and waits for `current` to start the next. */
  roundOver: boolean;
  settings: TicTacToeSettings;
}

/** A mark in a cell, or (with `next`) clearing a finished round's board. */
export interface TicTacToeMove {
  cell: number;
  next?: true;
}

export function normalizeTicTacToeSettings(raw: unknown): TicTacToeSettings {
  const value = (typeof raw === 'object' && raw !== null ? raw : {}) as Record<string, unknown>;
  const rounds = value.rounds;
  return {
    rounds:
      rounds === 1 || TIC_TAC_TOE_ROUNDS.includes(rounds as (typeof TIC_TAC_TOE_ROUNDS)[number])
        ? (rounds as number)
        : 3,
  };
}

/** Who starts a round: the match's first player, then the other, in turn. */
function starterOf(first: number, round: number): number {
  return round % 2 === 1 ? first : 1 - first;
}

/** "Round 2 of 5", or null for a single game. */
export function ticTacToeRoundLabel(state: TicTacToeState): string | null {
  if (state.settings.rounds <= 1) return null;
  return `Round ${state.round} of ${state.settings.rounds}`;
}

export const TIC_TAC_TOE_LINES: readonly (readonly number[])[] = [
  [0, 1, 2],
  [3, 4, 5],
  [6, 7, 8],
  [0, 3, 6],
  [1, 4, 7],
  [2, 5, 8],
  [0, 4, 8],
  [2, 4, 6],
];

/** "X" or "O" for a seat. */
export function ticTacToeMark(state: Pick<TicTacToeState, 'first'>, seat: number): 'X' | 'O' {
  return seat === state.first ? 'X' : 'O';
}

function winningLine(cells: readonly number[]): number[] | null {
  for (const line of TIC_TAC_TOE_LINES) {
    const [a, b, c] = line as [number, number, number];
    if (cells[a]! >= 0 && cells[a] === cells[b] && cells[a] === cells[c]) return [...line];
  }
  return null;
}

const emptyCells = () => Array.from({ length: 9 }, () => -1);

function setup(seats: number, settings: TicTacToeSettings, first: number): TicTacToeState {
  return {
    ...turnCore(seats, first),
    cells: emptyCells(),
    first,
    line: null,
    round: 1,
    wins: [0, 0],
    roundOver: false,
    settings: normalizeTicTacToeSettings(settings),
  };
}

const NEXT_ROUND: TicTacToeMove = { cell: 0, next: true };

function legal(state: TicTacToeState): TicTacToeMove[] {
  if (state.ranks) return [];
  if (state.roundOver) return [NEXT_ROUND];
  return state.cells.flatMap((v, cell) => (v < 0 ? [{ cell }] : []));
}

function isLegal(state: TicTacToeState, move: TicTacToeMove): boolean {
  if (state.ranks) return false;
  if (state.roundOver || move.next) return state.roundOver && move.next === true;
  return (
    Number.isInteger(move.cell) && move.cell >= 0 && move.cell < 9 && state.cells[move.cell] === -1
  );
}

/** The round just ended (`winner` −1 for a draw): the next round waits, or the match is over. */
function endRound(state: TicTacToeState, winner: number): TicTacToeState {
  const wins = [...state.wins];
  if (winner >= 0) wins[winner]! += 1;
  const next: TicTacToeState = { ...state, wins };
  const left = state.settings.rounds - state.round;
  const lead = Math.abs(wins[0]! - wins[1]!);
  if (left === 0 || lead > left) {
    const ranks =
      wins[0] === wins[1] ? placesDraw(next) : placesWithWinner(next, wins[0]! > wins[1]! ? 0 : 1);
    return { ...next, ranks };
  }
  return { ...next, roundOver: true, current: starterOf(state.first, state.round + 1) };
}

function apply(state: TicTacToeState, move: TicTacToeMove): TicTacToeState {
  if (!isLegal(state, move)) return state;
  if (move.next) {
    return {
      ...state,
      cells: emptyCells(),
      line: null,
      round: state.round + 1,
      roundOver: false,
      turns: state.turns + 1,
    };
  }
  const cells = [...state.cells];
  cells[move.cell] = state.current;
  const next: TicTacToeState = { ...state, cells, turns: state.turns + 1 };
  const line = winningLine(cells);
  if (line) return endRound({ ...next, line }, state.current);
  if (cells.every((v) => v >= 0)) return endRound(next, -1);
  return { ...next, current: 1 - state.current };
}

// Computer players

/**
 * The outcome for `me`: +(10 − plies) win, −(10 − plies) loss, 0 draw. Positions repeat a lot,
 * so each search keeps a table (the plies follow from the position for a given root).
 */
function minimax(
  cells: number[],
  me: number,
  toMove: number,
  depth: number,
  limit: number,
  memo: Map<string, number>,
): number {
  const line = winningLine(cells);
  if (line) return cells[line[0]!] === me ? 10 - depth : depth - 10;
  if (depth >= limit || cells.every((v) => v >= 0)) return 0;
  const key = cells.join('');
  const known = memo.get(key);
  if (known !== undefined) return known;
  let best = toMove === me ? -Infinity : Infinity;
  for (let i = 0; i < 9; i++) {
    if (cells[i] !== -1) continue;
    cells[i] = toMove;
    const score = minimax(cells, me, 1 - toMove, depth + 1, limit, memo);
    cells[i] = -1;
    best = toMove === me ? Math.max(best, score) : Math.min(best, score);
  }
  memo.set(key, best);
  return best;
}

function bestMoves(state: TicTacToeState, limit: number): number[] {
  const me = state.current;
  const cells = [...state.cells];
  const memo = new Map<string, number>();
  let best = -Infinity;
  let moves: number[] = [];
  for (let i = 0; i < 9; i++) {
    if (cells[i] !== -1) continue;
    cells[i] = me;
    const score = minimax(cells, me, 1 - me, 1, limit, memo);
    cells[i] = -1;
    if (score > best) {
      best = score;
      moves = [i];
    } else if (score === best) {
      moves.push(i);
    }
  }
  return moves;
}

export function chooseTicTacToeMove(
  state: TicTacToeState,
  level: BotLevel,
  random: Random,
): TicTacToeMove {
  if (state.roundOver) return NEXT_ROUND;
  const open = legal(state).map((m) => m.cell);
  const pick = (cells: number[]) => ({ cell: cells[random.int(cells.length)]! });
  if (open.length === 0) return { cell: 0 };
  switch (level) {
    case 'easy':
      // Takes a win it sees half the time; otherwise anywhere.
      return random.next() < 0.5 ? pick(bestMoves(state, 1)) : pick(open);
    case 'medium':
      // Sees its own win and the other's next win, nothing deeper.
      return pick(bestMoves(state, 2));
    case 'hard':
      // On an empty board every square draws with best play: skip the biggest search.
      if (open.length === 9) return pick([0, 2, 4, 6, 8]);
      return pick(bestMoves(state, 9));
  }
}

export const TIC_TAC_TOE: TurnRules<TicTacToeState, TicTacToeMove, TicTacToeSettings> = {
  id: 'tic-tac-toe',
  wireType: GameType.TIC_TAC_TOE,
  minPlayers: 2,
  maxPlayers: 2,
  dice: false,
  levels: true,
  turnMs: 30_000,
  defaultSettings: { rounds: 3 },
  normalizeSettings: normalizeTicTacToeSettings,
  settingsToWire: (settings) => ({
    case: 'ticTacToe',
    value: { rounds: settings.rounds > 1 ? settings.rounds : 0 },
  }),
  settingsFromWire: (create) =>
    normalizeTicTacToeSettings({
      rounds: create.settings.case === 'ticTacToe' ? create.settings.value.rounds || 1 : 1,
    }),
  setup,
  legal,
  isLegal,
  apply,
  skip: passTurn,
  leave: (state, seat) => leaveSeat(state, seat),
  bot: chooseTicTacToeMove,
  proxy: (state, random) => chooseTicTacToeMove(state, 'medium', random),
  moveToWire: (move) => ({
    case: 'ticTacToe',
    value: move.next ? { nextRound: true } : { cell: move.cell },
  }),
  moveFromWire: (wire) => {
    if (wire.play.case !== 'ticTacToe') return null;
    return wire.play.value.nextRound ? NEXT_ROUND : { cell: wire.play.value.cell };
  },
  sameMove: (a, b) =>
    (a.next === true) === (b.next === true) && (a.next === true || a.cell === b.cell),
  canonical: (s) => {
    const base = `${s.current}|${s.turns}|${s.first}|${s.cells.join(',')}|${s.left.map(Number).join('')}|${s.ranks?.join(',') ?? '-'}`;
    // A single game hashes as it did before rounds existed.
    if (s.settings.rounds <= 1) return base;
    return `${base}|${s.settings.rounds}|${s.round}|${s.wins.join(',')}|${Number(s.roundOver)}`;
  },
  restore(raw) {
    const core = restoreCore(raw, 2, 2);
    if (!core) return null;
    const s = raw as Partial<TicTacToeState>;
    const cells = intArray(s.cells, 9, -1, 1);
    if (!cells || (s.first !== 0 && s.first !== 1)) return null;
    // A game saved before rounds existed has no `rounds`: it stays a single game.
    const saved = (s.settings ?? {}) as Partial<TicTacToeSettings>;
    const settings = normalizeTicTacToeSettings({ rounds: saved.rounds ?? 1 });
    const round = Number.isInteger(s.round) ? s.round! : 1;
    if (round < 1 || round > settings.rounds) return null;
    const wins = intArray(s.wins ?? [0, 0], 2, 0, settings.rounds);
    if (!wins) return null;
    return {
      ...core,
      cells,
      first: s.first,
      line: winningLine(cells),
      round,
      wins,
      roundOver: s.roundOver === true && !core.ranks,
      settings,
    };
  },
  sideName: (state, seat) => ticTacToeMark(state, seat),
  rulesText: (settings) => [
    'Take turns putting your mark in an empty square. Whoever moves first plays X.',
    'Three in a row (across, down or diagonally) wins.',
    'A full board with no three in a row is a draw.',
    ...(settings.rounds > 1
      ? [
          `The match is ${settings.rounds} rounds. You take turns to start a round and keep your mark.`,
          'Whoever wins the most rounds wins the match. Drawn rounds count for nobody.',
        ]
      : []),
  ],
  note: (state, you, name) => {
    if (!state.roundOver) return null;
    const winner = state.line ? state.cells[state.line[0]!]! : -1;
    const result =
      winner < 0
        ? `Round ${state.round} is a draw`
        : `${winner === you ? 'You' : name(winner)} won round ${state.round}`;
    const next =
      state.current === you
        ? `you start round ${state.round + 1}`
        : `${name(state.current)} starts round ${state.round + 1}`;
    return `${result}: ${next}`;
  },
  resultDetail: (state) =>
    state.settings.rounds > 1
      ? `${Math.max(...state.wins)} ${Math.max(...state.wins) === 1 ? 'round' : 'rounds'} to ${Math.min(...state.wins)}`
      : null,
};
