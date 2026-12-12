import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { GAME_CATALOG } from './catalog';
import { seededRandom } from './random';
import { FAST_TURN_PACE } from './turn';
import { TurnController } from './turn-controller';
import { turnPassStatus } from './turn-labels';
import {
  cleanPassName,
  createTurnPass,
  isPassGame,
  normalizePassNames,
  normalizeTurnPassOptions,
  PASS_GAME_IDS,
  passName,
  passSeats,
  passSummary,
  restoreTurnPass,
  type TurnPassOptions,
} from './turn-pass';
import { CHESS, chessSideOf, type ChessState } from '../chess/rules';
import { DOTS_AND_BOXES, DOTS_WALL, type DotsState } from '../dots-and-boxes/rules';
import { LAST_CARD } from '../last-card/rules';
import { SNAKES_AND_LADDERS } from '../snakes-and-ladders/rules';
import { TIC_TAC_TOE } from '../tic-tac-toe/rules';
import { turnRules } from '../turn-games';

beforeEach(() => vi.useFakeTimers());
afterEach(() => vi.useRealTimers());

const opts = (players: number, settings: unknown = {}): TurnPassOptions => ({
  players,
  names: ['Asha', 'Ravi', 'Mo', 'Lena'],
  settings,
});

describe('pass-and-play games', () => {
  it('are the six games where nothing is hidden', () => {
    expect(PASS_GAME_IDS).toEqual([
      'ludo',
      'tic-tac-toe',
      'connect-four',
      'dots-and-boxes',
      'snakes-and-ladders',
      'chess',
    ]);
    expect(GAME_CATALOG.filter((entry) => entry.passAndPlay).map((entry) => entry.id)).toEqual(
      PASS_GAME_IDS,
    );
    expect(isPassGame('chess')).toBe(true);
    expect(isPassGame('poker')).toBe(false);
    expect(isPassGame('twenty-nine')).toBe(false);
    expect(isPassGame('nonsense')).toBe(false);
  });

  it('cleans names: trimmed, at most 20 characters, never a split emoji', () => {
    expect(cleanPassName('  Asha  ')).toBe('Asha');
    expect(cleanPassName('x'.repeat(25))).toHaveLength(20);
    const emoji = cleanPassName('😀'.repeat(21));
    expect(Array.from(emoji)).toHaveLength(20);
    expect(emoji).toBe('😀'.repeat(20));
    expect(cleanPassName(7)).toBe('');
    expect(normalizePassNames(['A', 7])).toEqual(['A', '', '', '']);
    expect(normalizePassNames('nope')).toEqual(['', '', '', '']);
    expect(passName(['', '   '], 1)).toBe('Player 2');
    expect(passName(['Asha'], 0)).toBe('Asha');
    expect(passName([], 3)).toBe('Player 4');
    expect(passSeats(3)).toEqual(['player', 'player', 'player']);
  });

  it('keeps the player count inside the game’s range', () => {
    expect(normalizeTurnPassOptions(SNAKES_AND_LADDERS, { players: 9 }).players).toBe(4);
    expect(normalizeTurnPassOptions(SNAKES_AND_LADDERS, { players: 2.5 }).players).toBe(2);
    expect(normalizeTurnPassOptions(SNAKES_AND_LADDERS, { players: 0 }).players).toBe(2);
    expect(normalizeTurnPassOptions(TIC_TAC_TOE, { players: 4 }).players).toBe(2);
    expect(normalizeTurnPassOptions(TIC_TAC_TOE, null)).toEqual({
      players: 2,
      names: ['', '', '', ''],
      settings: { rounds: 3 },
    });
  });

  it('start with every count the game allows, the given player first', () => {
    for (const id of PASS_GAME_IDS) {
      if (id === 'ludo') continue;
      const rules = turnRules(id);
      for (let players = rules.minPlayers; players <= rules.maxPlayers; players++) {
        for (let first = 0; first < players; first++) {
          const game = createTurnPass(rules, opts(players), 5, first, seededRandom(first));
          expect(game.state.seats, id).toBe(players);
          expect(game.state.current, id).toBe(first);
          expect(game.mode).toBe('pass');
          expect(game.first).toBe(first);
        }
      }
    }
    // Play again after the last player started goes back to the first.
    expect(createTurnPass(SNAKES_AND_LADDERS, opts(3), 0, 3).state.current).toBe(0);
  });

  it('Chess: the player who starts plays White; Dots and Boxes gets its starting walls', () => {
    expect(chessSideOf(createTurnPass(CHESS, opts(2), 0, 0).state as ChessState, 0)).toBe('white');
    expect(chessSideOf(createTurnPass(CHESS, opts(2), 0, 1).state as ChessState, 1)).toBe('white');
    const dots = createTurnPass(DOTS_AND_BOXES, opts(2, { size: 5, walls: 'lots' }), 0);
    expect((dots.state as DotsState).lines).toContain(DOTS_WALL);
  });

  it('refuses games with hidden cards', () => {
    expect(() => createTurnPass(LAST_CARD, opts(2), 0)).toThrow();
  });

  it('saves and restores; drops saves that do not fit', () => {
    const game = createTurnPass(TIC_TAC_TOE, opts(2), 9, 1);
    expect(restoreTurnPass(TIC_TAC_TOE, JSON.parse(JSON.stringify(game)))).toEqual(game);
    expect(restoreTurnPass(CHESS, JSON.parse(JSON.stringify(game)))).toBeNull();
    expect(restoreTurnPass(TIC_TAC_TOE, { ...game, mode: undefined })).toBeNull();
    expect(restoreTurnPass(TIC_TAC_TOE, { ...game, version: 2 })).toBeNull();
    expect(restoreTurnPass(TIC_TAC_TOE, 'garbage')).toBeNull();
    const snakes = createTurnPass(SNAKES_AND_LADDERS, opts(3), 0);
    expect(
      restoreTurnPass(SNAKES_AND_LADDERS, {
        ...snakes,
        options: { ...snakes.options, players: 4 },
      }),
    ).toBeNull();
    const card = { ...game, game: 'last-card' };
    expect(restoreTurnPass(LAST_CARD, card)).toBeNull();
  });

  it('sums up an unfinished game for the Games tab', () => {
    expect(passSummary(['Asha', 'Ravi'], 2, 1)).toBe(
      "Pass and play with Asha and Ravi · Ravi's turn",
    );
    expect(passSummary(['Asha', '', 'Mo', 'Lena'], 3, 1)).toBe(
      "Pass and play with Asha, Player 2 and Mo · Player 2's turn",
    );
  });

  it('says whose turn it is by name, and who won', () => {
    const names = (seat: number) => ['Asha', 'Ravi'][seat]!;
    const ttt = new TurnController({
      rules: TIC_TAC_TOE,
      state: TIC_TAC_TOE.setup(2, TIC_TAC_TOE.defaultSettings, 0),
      seats: passSeats(2),
      level: 'medium',
      random: seededRandom(1),
      pace: FAST_TURN_PACE,
    });
    expect(turnPassStatus(TIC_TAC_TOE, ttt.getView(), names)).toBe("Asha's turn");
    ttt.dispose();
    const snakes = new TurnController({
      rules: SNAKES_AND_LADDERS,
      state: SNAKES_AND_LADDERS.setup(2, SNAKES_AND_LADDERS.defaultSettings, 1),
      seats: passSeats(2),
      level: 'medium',
      random: seededRandom(2),
      pace: FAST_TURN_PACE,
    });
    expect(turnPassStatus(SNAKES_AND_LADDERS, snakes.getView(), names)).toBe(
      "Ravi's turn: roll the die",
    );
    snakes.roll();
    expect(turnPassStatus(SNAKES_AND_LADDERS, snakes.getView(), names)).toBe('Ravi is rolling…');
    snakes.dispose();
    const chess = new TurnController({
      rules: CHESS,
      state: CHESS.setup(2, CHESS.defaultSettings, 0),
      seats: passSeats(2),
      level: 'medium',
      random: seededRandom(3),
    });
    chess.resign();
    expect(turnPassStatus(CHESS, chess.getView(), names)).toBe('Ravi won');
    chess.dispose();
  });
});
