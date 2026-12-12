import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { seededRandom } from './random';
import { FAST_TURN_PACE, type TurnCore } from './turn';
import { TurnController } from './turn-controller';
import { isDraw, turnResultLine, turnSoloStatus } from './turn-labels';
import { createTurnSolo, normalizeTurnSoloOptions, restoreTurnSolo } from './turn-solo';
import { CHESS } from '../chess/rules';
import { DOTS_AND_BOXES } from '../dots-and-boxes/rules';
import { SNAKES_AND_LADDERS } from '../snakes-and-ladders/rules';
import { TIC_TAC_TOE, type TicTacToeMove, type TicTacToeState } from '../tic-tac-toe/rules';
import { TURN_GAME_IDS, turnRules } from '../turn-games';

beforeEach(() => {
  vi.useFakeTimers();
});
afterEach(() => {
  vi.useRealTimers();
});

describe('solo turn games', () => {
  it('Tic-Tac-Toe against Hard: the user moves, the computer answers, the end is reported once', async () => {
    const solo = createTurnSolo(TIC_TAC_TOE, { computers: 1, level: 'hard', settings: {} }, 1);
    const saved: TurnCore[] = [];
    const over = vi.fn();
    const controller = new TurnController<TicTacToeState, TicTacToeMove, unknown>({
      rules: TIC_TAC_TOE,
      state: solo.state as TicTacToeState,
      seats: solo.seats,
      level: 'hard',
      random: seededRandom(1),
      pace: FAST_TURN_PACE,
      onState: (state) => saved.push(state),
      onOver: over,
    });
    expect(controller.getView().waiting).toBe('you');
    expect(turnSoloStatus(TIC_TAC_TOE, controller.getView())).toBe('Your turn');
    for (let i = 0; i < 20 && controller.getView().waiting !== 'over'; i++) {
      const view = controller.getView();
      if (view.waiting === 'you') controller.move(view.legal[0]!);
      await vi.advanceTimersByTimeAsync(1_000);
    }
    const view = controller.getView();
    expect(view.waiting).toBe('over');
    expect(over).toHaveBeenCalledTimes(1);
    // Playing the first free square every time loses to Hard.
    expect(over.mock.calls[0]![0]).toBe(2);
    expect(turnSoloStatus(TIC_TAC_TOE, view)).toBe('You lost');
    expect(saved[saved.length - 1]).toEqual(view.state);
    controller.dispose();
  });

  it('refuses moves out of turn and illegal moves', () => {
    const solo = createTurnSolo(TIC_TAC_TOE, { computers: 1, level: 'easy', settings: {} }, 1, 1);
    const controller = new TurnController({
      rules: TIC_TAC_TOE,
      state: solo.state as TicTacToeState,
      seats: solo.seats,
      level: 'easy',
      random: seededRandom(2),
    });
    expect(controller.getView().waiting).toBe('them');
    controller.move({ cell: 0 });
    expect(controller.getView().state.cells[0]).toBe(-1);
    controller.dispose();
  });

  it('Snakes and Ladders: everyone only rolls, to the end', async () => {
    const solo = createTurnSolo(
      SNAKES_AND_LADDERS,
      { computers: 3, level: 'medium', settings: {} },
      1,
    );
    const controller = new TurnController({
      rules: SNAKES_AND_LADDERS,
      state: solo.state as never,
      seats: solo.seats,
      level: 'medium',
      random: seededRandom(3),
      pace: FAST_TURN_PACE,
    });
    for (let i = 0; i < 5_000 && controller.getView().waiting !== 'over'; i++) {
      if (controller.getView().waiting === 'you') controller.roll();
      await vi.advanceTimersByTimeAsync(500);
    }
    expect(controller.getView().waiting).toBe('over');
    expect(controller.getView().last?.kind).toBe('roll');
    controller.dispose();
  });

  it('quitting ends the game at once as a loss; the computers still in share first', async () => {
    const solo = createTurnSolo(
      DOTS_AND_BOXES,
      { computers: 2, level: 'easy', settings: {} },
      1,
      1,
    );
    const saved: TurnCore[] = [];
    const over = vi.fn();
    const controller = new TurnController({
      rules: DOTS_AND_BOXES,
      state: solo.state as never,
      seats: solo.seats,
      level: 'easy',
      random: seededRandom(4),
      pace: FAST_TURN_PACE,
      onState: (state) => saved.push(state),
      onOver: over,
    });
    // A computer player is thinking: quitting stops its turn.
    expect(controller.getView().waiting).toBe('them');
    controller.resign();
    expect(over).toHaveBeenCalledTimes(1);
    expect(over.mock.calls[0]![0]).toBe(3);
    const view = controller.getView();
    expect(view.waiting).toBe('over');
    expect(view.state.ranks).toEqual([3, 1, 1]);
    expect(view.last?.kind).toBe('leave');
    expect(turnSoloStatus(DOTS_AND_BOXES, view)).toBe('You left the game');
    expect(saved.at(-1)).toEqual(view.state);
    await vi.advanceTimersByTimeAsync(10_000);
    expect(controller.getView().state).toBe(view.state);
    controller.resign();
    expect(over).toHaveBeenCalledTimes(1);
    controller.dispose();
  });

  it('with friends, the last player in wins when everyone else leaves (every turn game)', () => {
    for (const id of TURN_GAME_IDS) {
      const rules = turnRules(id);
      const seats = Math.min(rules.maxPlayers, 4);
      let state = rules.setup(seats, rules.defaultSettings, 0);
      if (id === 'call-bridge') {
        // Call Bridge needs four: the first leave ends it, the leaver last.
        state = rules.leave(state, 1);
        expect(state.ranks, id).not.toBeNull();
        expect(state.ranks![1], id).toBe(4);
        continue;
      }
      if (id === 'twenty-nine') {
        // 29 needs four too: the first leave ends it and the leaver's side loses.
        state = rules.leave(state, 1);
        expect(state.ranks, id).toEqual([1, 4, 1, 3]);
        expect(turnResultLine(state, 0, String, rules), id).toBe('Your side won!');
        expect(turnResultLine(state, 3, String, rules), id).toBe('Your side lost');
        expect(
          turnResultLine(state, -1, (s) => `Seat ${s}`, rules),
          id,
        ).toBe('Seat 0 and Seat 2 won');
        continue;
      }
      for (let seat = 1; seat < seats; seat++) {
        expect(state.ranks, `${id} before seat ${seat} leaves`).toBeNull();
        state = rules.leave(state, seat);
      }
      expect(state.ranks?.[0], id).toBe(1);
      expect(isDraw(state), id).toBe(false);
      expect(turnResultLine(state, 0, String), id).toBe('You won!');
    }
  });

  it('saves and restores solo games; options stay in range', () => {
    const solo = createTurnSolo(
      DOTS_AND_BOXES,
      { computers: 9, level: 'hard', settings: { size: 6 } },
      5,
    );
    expect(solo.seats).toEqual(['you', 'computer', 'computer', 'computer']);
    // Setups saved before starting walls existed have none.
    expect(solo.options.settings).toEqual({ size: 6, walls: 'none' });
    const back = restoreTurnSolo(DOTS_AND_BOXES, JSON.parse(JSON.stringify(solo)));
    expect(back).toEqual(solo);
    expect(restoreTurnSolo(TIC_TAC_TOE, JSON.parse(JSON.stringify(solo)))).toBeNull();
    expect(normalizeTurnSoloOptions(TIC_TAC_TOE, { computers: 3, level: 'x' })).toEqual({
      computers: 1,
      level: 'medium',
      settings: { rounds: 3 },
    });
  });
});

describe('pass and play', () => {
  it('waits for every person in turn and never reports a result', async () => {
    const over = vi.fn();
    const controller = new TurnController<TicTacToeState, TicTacToeMove, unknown>({
      rules: TIC_TAC_TOE,
      state: TIC_TAC_TOE.setup(2, TIC_TAC_TOE.defaultSettings, 0),
      seats: ['player', 'player'],
      level: 'medium',
      random: seededRandom(7),
      pace: FAST_TURN_PACE,
      onOver: over,
    });
    expect(controller.getView().you).toBe(-1);
    expect(controller.getView().waiting).toBe('you');
    controller.move(controller.getView().legal[0]!);
    await vi.advanceTimersByTimeAsync(1_000);
    expect(controller.getView().state.current).toBe(1);
    expect(controller.getView().waiting).toBe('you');
    for (let i = 0; i < 200 && controller.getView().waiting !== 'over'; i++) {
      const view = controller.getView();
      if (view.waiting === 'you') controller.move(view.legal[0]!);
      await vi.advanceTimersByTimeAsync(1_000);
    }
    expect(controller.getView().waiting).toBe('over');
    expect(over).not.toHaveBeenCalled();
    controller.dispose();
  });

  it('rolls once for a double tap (Snakes and Ladders)', async () => {
    const saved: TurnCore[] = [];
    const controller = new TurnController({
      rules: SNAKES_AND_LADDERS,
      state: SNAKES_AND_LADDERS.setup(3, SNAKES_AND_LADDERS.defaultSettings, 0),
      seats: ['player', 'player', 'player'],
      level: 'medium',
      random: seededRandom(8),
      pace: FAST_TURN_PACE,
      onState: (state) => saved.push(state),
    });
    controller.roll();
    controller.roll();
    expect(controller.getView().waiting).toBe('rolling');
    await vi.advanceTimersByTimeAsync(FAST_TURN_PACE.roll + 1);
    expect(saved).toHaveLength(1);
    controller.dispose();
  });

  it('resign hands Chess to the other player', () => {
    const controller = new TurnController({
      rules: CHESS,
      state: CHESS.setup(2, CHESS.defaultSettings, 0),
      seats: ['player', 'player'],
      level: 'medium',
      random: seededRandom(9),
    });
    controller.resign();
    expect(controller.getView().state.ranks).toEqual([2, 1]);
    expect(controller.getView().state.left[0]).toBe(true);
    controller.dispose();
  });

  it('refuses a game with nobody on this device', () => {
    expect(
      () =>
        new TurnController({
          rules: TIC_TAC_TOE,
          state: TIC_TAC_TOE.setup(2, TIC_TAC_TOE.defaultSettings, 0),
          seats: ['computer', 'computer'],
          level: 'medium',
          random: seededRandom(10),
        }),
    ).toThrow('a person');
  });
});
