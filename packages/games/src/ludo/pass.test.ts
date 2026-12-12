import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { FAST_PACE, LudoController } from './controller';
import { ludoPassStatus, ludoRollNote } from './labels';
import {
  createLudoPass,
  DEFAULT_LUDO_PASS,
  ludoPassColors,
  ludoPassName,
  ludoPassPlayer,
  normalizeLudoPassOptions,
  restoreLudoPass,
} from './pass';
import { colorsFor, DEFAULT_LUDO_SETTINGS, seatOf } from './rules';
import { passSeats } from '../core/turn-pass';

beforeEach(() => vi.useFakeTimers());
afterEach(() => vi.useRealTimers());

describe('Ludo in pass and play', () => {
  it('gives Player 1 the chosen colour and the others the next corners', () => {
    for (const players of [2, 3, 4]) {
      expect(ludoPassColors({ ...DEFAULT_LUDO_PASS, players, color: 'green' })).toEqual(
        colorsFor(players, 'green'),
      );
    }
  });

  it('starts with the given player and names seats by player, not by seat order', () => {
    const options = {
      players: 3,
      color: 'yellow' as const,
      names: ['A', 'B', 'C', ''],
      settings: DEFAULT_LUDO_SETTINGS,
    };
    const game = createLudoPass(options, 0, 1);
    expect(game.mode).toBe('pass');
    expect(game.state.players).toHaveLength(3);
    expect(game.state.players[game.state.current]!.color).toBe(ludoPassColors(options)[1]);
    const yellow = seatOf(game.state, 'yellow');
    expect(ludoPassPlayer(game, yellow)).toBe(0);
    expect(ludoPassName(game, yellow)).toBe('A');
    expect(ludoPassName(game, seatOf(game.state, ludoPassColors(options)[2]!))).toBe('C');
    expect(
      createLudoPass(options, 0, 3).state.players[createLudoPass(options, 0, 3).state.current]!
        .color,
    ).toBe('yellow');
  });

  it('keeps options in range', () => {
    expect(normalizeLudoPassOptions({ players: 7, color: 'pink', names: [' Zed '] })).toEqual({
      players: 4,
      color: 'red',
      names: ['Zed', '', '', ''],
      settings: DEFAULT_LUDO_SETTINGS,
    });
    expect(normalizeLudoPassOptions(undefined).players).toBe(2);
  });

  it('saves and restores; drops saves whose colours do not fit their options', () => {
    const game = createLudoPass({ ...DEFAULT_LUDO_PASS, players: 4, names: ['A', 'B'] }, 5, 2);
    expect(restoreLudoPass(JSON.parse(JSON.stringify(game)))).toEqual(game);
    expect(restoreLudoPass({ ...game, options: { ...game.options, players: 3 } })).toBeNull();
    // Two players sit in opposite corners: options naming other colours don't fit the board.
    const two = createLudoPass({ ...DEFAULT_LUDO_PASS, players: 2, color: 'red' }, 5);
    expect(restoreLudoPass({ ...two, options: { ...two.options, color: 'green' } })).toBeNull();
    expect(restoreLudoPass({ ...game, mode: undefined })).toBeNull();
    expect(restoreLudoPass(null)).toBeNull();
  });

  it('says whose turn it is by name', () => {
    const game = createLudoPass(
      { ...DEFAULT_LUDO_PASS, players: 2, names: ['Asha', 'Ravi'] },
      0,
      1,
    );
    const controller = new LudoController({
      state: game.state,
      seats: passSeats(2),
      level: 'medium',
      // A 3 with every piece in the yard: nothing moves.
      random: { next: () => 0, int: () => 0, die: () => 3 },
      pace: FAST_PACE,
    });
    const name = (seat: number) => ludoPassName(game, seat);
    expect(ludoPassStatus(controller.getView(), name)).toBe("Ravi's turn: roll the dice");
    controller.roll();
    expect(ludoPassStatus(controller.getView(), name)).toBe('Ravi is rolling…');
    vi.advanceTimersByTime(FAST_PACE.roll);
    expect(ludoRollNote(controller.getView(), name)).toBe('Ravi rolled 3: no piece can move');
    controller.dispose();
  });
});
