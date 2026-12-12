import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { useGames } from './store';

beforeEach(() => vi.useFakeTimers({ now: 1_000 }));
afterEach(() => vi.useRealTimers());

describe('pass-and-play games in the store', () => {
  it('starts, saves and replaces pass games without touching the record', () => {
    const g = useGames.getState().startTurnPass('tic-tac-toe', {
      players: 2,
      names: ['Asha', 'Ravi', '', ''],
      settings: {},
    });
    const old = g.startedAt;
    vi.setSystemTime(old + 10);
    const next = useGames.getState().startTurnPass('tic-tac-toe', g.options, 1);
    // A save from the screen of the game just replaced is ignored.
    useGames.getState().saveTurnPassState('tic-tac-toe', old, { ...g.state, turns: 99 });
    expect(useGames.getState().turnPass['tic-tac-toe']).toEqual(next);
    expect(next.state.current).toBe(1);
    useGames.getState().saveTurnPassState('tic-tac-toe', next.startedAt, {
      ...next.state,
      turns: 5,
    });
    expect(useGames.getState().turnPass['tic-tac-toe']?.state.turns).toBe(5);
    expect(useGames.getState().stats).toEqual({});
    expect(useGames.getState().passNames.slice(0, 2)).toEqual(['Asha', 'Ravi']);
    expect(useGames.getState().turnPassSetups['tic-tac-toe']?.players).toBe(2);
  });

  it('keeps a Ludo pass game apart from the game against the computer', () => {
    const solo = useGames.getState().solo;
    const game = useGames.getState().startLudoPass({
      players: 3,
      color: 'green',
      names: ['A', 'B', 'C', ''],
      settings: useGames.getState().ludoPassSetup.settings,
    });
    expect(useGames.getState().ludoPass).toEqual(game);
    expect(useGames.getState().solo).toBe(solo);
    useGames.getState().saveLudoPassState(game.startedAt - 1, { ...game.state, current: 2 });
    expect(useGames.getState().ludoPass?.state.current).toBe(game.state.current);
    expect(useGames.getState().ludoPassSetup.players).toBe(3);
    expect(useGames.getState().passNames.slice(0, 3)).toEqual(['A', 'B', 'C']);
  });
});
