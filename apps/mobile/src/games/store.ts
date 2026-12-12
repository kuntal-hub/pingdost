// Games on this phone (ADR 0049): the last solo setups, the unfinished solo games, the stats and
// the preferences. All in the encrypted local settings; nothing leaves the phone.
import { AppState } from 'react-native';
import { z } from 'zod';
import { create } from 'zustand';

import { getCryptoContext } from '@/crypto/bootstrap';
import { readSetting, SETTING_KEYS, writeSetting } from '@/db/settings';
import {
  createLudoPass,
  createLudoSolo,
  createTurnPass,
  createTurnSolo,
  DEFAULT_LUDO_PASS,
  DEFAULT_LUDO_SOLO,
  defaultTurnPassOptions,
  defaultTurnSoloOptions,
  normalizeLudoPassOptions,
  normalizeLudoSoloOptions,
  normalizePassNames,
  normalizeTurnPassOptions,
  normalizeStats,
  normalizeTurnSoloOptions,
  recordResult,
  PASS_GAME_IDS,
  restoreLudoPass,
  restoreLudoSolo,
  restoreTurnPass,
  restoreTurnSolo,
  TURN_GAME_IDS,
  turnRules,
  type BotLevel,
  type GameId,
  type LudoPassGame,
  type LudoPassOptions,
  type LudoSoloGame,
  type LudoSoloOptions,
  type LudoState,
  type StatsBook,
  type TurnCore,
  type TurnGameId,
  type TurnPassGame,
  type TurnPassOptions,
  type TurnSoloGame,
  type TurnSoloOptions,
} from '@pingdost/games';

const Stored = z.unknown();

type TurnSetups = Partial<Record<TurnGameId, TurnSoloOptions>>;
type TurnSolos = Partial<Record<TurnGameId, TurnSoloGame>>;
type TurnPassSetups = Partial<Record<TurnGameId, TurnPassOptions>>;
type TurnPasses = Partial<Record<TurnGameId, TurnPassGame>>;

interface GamesState {
  loaded: boolean;
  ludoSetup: LudoSoloOptions;
  /** The last setup of each turn game (Phase 43). */
  turnSetups: TurnSetups;
  autoMove: boolean;
  /** Game sounds (ADR 0050), on by default. */
  sounds: boolean;
  stats: StatsBook;
  /** The unfinished solo Ludo game, if any. */
  solo: LudoSoloGame | null;
  /** The unfinished solo game of each turn game. */
  turnSolo: TurnSolos;
  /** Pass and play: the last setups, the names last typed (four), the unfinished games. */
  ludoPassSetup: LudoPassOptions;
  turnPassSetups: TurnPassSetups;
  passNames: string[];
  ludoPass: LudoPassGame | null;
  turnPass: TurnPasses;
  load(): Promise<void>;
  /** Starts a new solo game with these options; replacing an unfinished one records a loss. */
  startSolo(options: LudoSoloOptions): LudoSoloGame;
  /** Saves the solo game's state after a roll or move. */
  saveSoloState(state: LudoState): void;
  /** Forgets the solo game (finished or abandoned). */
  clearSolo(): void;
  startTurnSolo(game: TurnGameId, options: TurnSoloOptions, first?: number): TurnSoloGame;
  /** Saves a solo turn game's state, if it is still the saved one. */
  saveTurnState(game: TurnGameId, startedAt: number, state: TurnCore): void;
  clearTurnSolo(game: TurnGameId): void;
  /** A new pass-and-play game; it replaces an unfinished one and keeps no result. */
  startLudoPass(options: LudoPassOptions, first?: number): LudoPassGame;
  /** Saves the state if `startedAt` is still the saved game's (a replaced game's screen can't). */
  saveLudoPassState(startedAt: number, state: LudoState): void;
  startTurnPass(game: TurnGameId, options: TurnPassOptions, first?: number): TurnPassGame;
  saveTurnPassState(game: TurnGameId, startedAt: number, state: TurnCore): void;
  setAutoMove(autoMove: boolean): void;
  setSounds(sounds: boolean): void;
  record(game: GameId, mode: { solo: BotLevel } | 'friends', won: boolean): void;
}

/** The setup to show for a turn game: the last one used, else the defaults. */
export function turnSetupOf(state: Pick<GamesState, 'turnSetups'>, game: TurnGameId) {
  return state.turnSetups[game] ?? defaultTurnSoloOptions(turnRules(game));
}

/** The pass-and-play setup to show: the last one used, with the names last typed. */
export function ludoPassSetupOf(
  state: Pick<GamesState, 'ludoPassSetup' | 'passNames'>,
): LudoPassOptions {
  return { ...state.ludoPassSetup, names: state.passNames };
}

export function turnPassSetupOf(
  state: Pick<GamesState, 'turnPassSetups' | 'passNames'>,
  game: TurnGameId,
): TurnPassOptions {
  const setup = state.turnPassSetups[game] ?? defaultTurnPassOptions(turnRules(game));
  return { ...setup, names: state.passNames };
}

// Writes go out one at a time, in order, so a later save never lands before an earlier one.
let queue: Promise<void> = Promise.resolve();
function persist(key: string, value: unknown): void {
  queue = queue
    .then(async () => {
      const { db } = (await getCryptoContext()).database;
      await writeSetting(db, key, value);
    })
    .catch(() => undefined);
}

// A solo game's state changes with every step. Encrypting and writing all the saved games took 40
// to 240 ms of the JS thread each time, in the middle of the next step's motion (CHANGES
// 2026-12-03). States are saved once play pauses (at the latest a few seconds after a change),
// and at once when the app leaves the foreground or the game's screen closes.
const STATE_SAVE_QUIET_MS = 900;
const STATE_SAVE_MAX_MS = 4000;
const unsaved = new Map<string, () => unknown>();
let saveTimer: ReturnType<typeof setTimeout> | null = null;
let firstUnsaved = 0;
function persistSoon(key: string, value: () => unknown): void {
  if (unsaved.size === 0) firstUnsaved = Date.now();
  unsaved.set(key, value);
  if (saveTimer) clearTimeout(saveTimer);
  const wait = Math.min(STATE_SAVE_QUIET_MS, firstUnsaved + STATE_SAVE_MAX_MS - Date.now());
  saveTimer = setTimeout(flushGameSaves, Math.max(0, wait));
}

/** Writes the game states that wait to be saved (now, in order). */
export function flushGameSaves(): void {
  if (saveTimer) clearTimeout(saveTimer);
  saveTimer = null;
  for (const [key, value] of unsaved) persist(key, value());
  unsaved.clear();
}

AppState.addEventListener('change', (next) => {
  if (next !== 'active') flushGameSaves();
});

function prefsOf(state: GamesState): unknown {
  return {
    ludoSetup: state.ludoSetup,
    turnSetups: state.turnSetups,
    ludoPassSetup: state.ludoPassSetup,
    turnPassSetups: state.turnPassSetups,
    passNames: state.passNames,
    autoMove: state.autoMove,
    sounds: state.sounds,
    stats: state.stats,
  };
}

function readTurnSetups(raw: unknown): TurnSetups {
  const value = (typeof raw === 'object' && raw !== null ? raw : {}) as Record<string, unknown>;
  const out: TurnSetups = {};
  for (const id of TURN_GAME_IDS) {
    if (value[id] !== undefined) out[id] = normalizeTurnSoloOptions(turnRules(id), value[id]);
  }
  return out;
}

function readTurnSolos(raw: unknown): TurnSolos {
  const value = (typeof raw === 'object' && raw !== null ? raw : {}) as Record<string, unknown>;
  const out: TurnSolos = {};
  for (const id of TURN_GAME_IDS) {
    const game = restoreTurnSolo(turnRules(id), value[id]);
    if (game) out[id] = game;
  }
  return out;
}

function passesOf(state: GamesState): unknown {
  return { ludo: state.ludoPass, turn: state.turnPass };
}

function readTurnPasses(
  rawSetups: unknown,
  rawGames: unknown,
): { setups: TurnPassSetups; games: TurnPasses } {
  const setupsIn = (typeof rawSetups === 'object' && rawSetups !== null ? rawSetups : {}) as Record<
    string,
    unknown
  >;
  const gamesIn = (typeof rawGames === 'object' && rawGames !== null ? rawGames : {}) as Record<
    string,
    unknown
  >;
  const setups: TurnPassSetups = {};
  const games: TurnPasses = {};
  for (const id of PASS_GAME_IDS) {
    if (id === 'ludo') continue;
    if (setupsIn[id] !== undefined) {
      setups[id] = normalizeTurnPassOptions(turnRules(id), setupsIn[id]);
    }
    const game = restoreTurnPass(turnRules(id), gamesIn[id]);
    if (game) games[id] = game;
  }
  return { setups, games };
}

export const useGames = create<GamesState>()((set, get) => ({
  loaded: false,
  ludoSetup: DEFAULT_LUDO_SOLO,
  turnSetups: {},
  autoMove: true,
  sounds: true,
  stats: {},
  solo: null,
  turnSolo: {},
  ludoPassSetup: DEFAULT_LUDO_PASS,
  turnPassSetups: {},
  passNames: normalizePassNames([]),
  ludoPass: null,
  turnPass: {},

  async load() {
    if (get().loaded) return;
    const { db } = (await getCryptoContext()).database;
    const [prefs, solo, turnSolo, passes] = await Promise.all([
      readSetting(db, SETTING_KEYS.games, Stored),
      readSetting(db, SETTING_KEYS.gameSolo, Stored),
      readSetting(db, SETTING_KEYS.gameTurnSolo, Stored),
      readSetting(db, SETTING_KEYS.gamePass, Stored),
    ]);
    const value = (typeof prefs === 'object' && prefs !== null ? prefs : {}) as Record<
      string,
      unknown
    >;
    const saved = (typeof passes === 'object' && passes !== null ? passes : {}) as Record<
      string,
      unknown
    >;
    const turnPasses = readTurnPasses(value.turnPassSetups, saved.turn);
    set({
      loaded: true,
      ludoSetup: normalizeLudoSoloOptions(value.ludoSetup),
      turnSetups: readTurnSetups(value.turnSetups),
      autoMove: typeof value.autoMove === 'boolean' ? value.autoMove : true,
      sounds: typeof value.sounds === 'boolean' ? value.sounds : true,
      stats: normalizeStats(value.stats),
      solo: restoreLudoSolo(solo),
      turnSolo: readTurnSolos(turnSolo),
      ludoPassSetup: value.ludoPassSetup
        ? normalizeLudoPassOptions(value.ludoPassSetup)
        : DEFAULT_LUDO_PASS,
      turnPassSetups: turnPasses.setups,
      passNames: normalizePassNames(value.passNames),
      ludoPass: restoreLudoPass(saved.ludo),
      turnPass: turnPasses.games,
    });
  },

  startSolo(options) {
    // Replacing an unfinished game quits it: a loss.
    const replaced = get().solo;
    if (replaced && replaced.state.phase !== 'over') {
      get().record('ludo', { solo: replaced.options.level }, false);
    }
    const solo = createLudoSolo(options, Date.now());
    set({ solo, ludoSetup: solo.options });
    persist(SETTING_KEYS.gameSolo, solo);
    persist(SETTING_KEYS.games, prefsOf(get()));
    return solo;
  },

  saveSoloState(state) {
    const current = get().solo;
    if (!current) return;
    const solo = { ...current, state };
    set({ solo });
    persistSoon(SETTING_KEYS.gameSolo, () => get().solo);
  },

  clearSolo() {
    set({ solo: null });
    unsaved.delete(SETTING_KEYS.gameSolo);
    persist(SETTING_KEYS.gameSolo, null);
  },

  startTurnSolo(game, options, first = 0) {
    const replaced = get().turnSolo[game];
    if (replaced && replaced.state.ranks === null) {
      get().record(game, { solo: replaced.options.level }, false);
    }
    const solo = createTurnSolo(turnRules(game), options, Date.now(), first);
    set({
      turnSolo: { ...get().turnSolo, [game]: solo },
      turnSetups: { ...get().turnSetups, [game]: solo.options },
    });
    persist(SETTING_KEYS.gameTurnSolo, get().turnSolo);
    persist(SETTING_KEYS.games, prefsOf(get()));
    return solo;
  },

  saveTurnState(game, startedAt, state) {
    const current = get().turnSolo[game];
    if (!current || current.startedAt !== startedAt) return;
    set({ turnSolo: { ...get().turnSolo, [game]: { ...current, state } } });
    persistSoon(SETTING_KEYS.gameTurnSolo, () => get().turnSolo);
  },

  clearTurnSolo(game) {
    const next = { ...get().turnSolo };
    delete next[game];
    set({ turnSolo: next });
    unsaved.delete(SETTING_KEYS.gameTurnSolo);
    persist(SETTING_KEYS.gameTurnSolo, next);
  },

  startLudoPass(options, first = 0) {
    const game = createLudoPass(options, Date.now(), first);
    set({ ludoPass: game, ludoPassSetup: game.options, passNames: game.options.names });
    unsaved.delete(SETTING_KEYS.gamePass);
    persist(SETTING_KEYS.gamePass, passesOf(get()));
    persist(SETTING_KEYS.games, prefsOf(get()));
    return game;
  },

  saveLudoPassState(startedAt, state) {
    const current = get().ludoPass;
    if (!current || current.startedAt !== startedAt) return;
    set({ ludoPass: { ...current, state } });
    persistSoon(SETTING_KEYS.gamePass, () => passesOf(get()));
  },

  startTurnPass(game, options, first = 0) {
    const created = createTurnPass(turnRules(game), options, Date.now(), first);
    set({
      turnPass: { ...get().turnPass, [game]: created },
      turnPassSetups: { ...get().turnPassSetups, [game]: created.options },
      passNames: created.options.names,
    });
    unsaved.delete(SETTING_KEYS.gamePass);
    persist(SETTING_KEYS.gamePass, passesOf(get()));
    persist(SETTING_KEYS.games, prefsOf(get()));
    return created;
  },

  saveTurnPassState(game, startedAt, state) {
    const current = get().turnPass[game];
    if (!current || current.startedAt !== startedAt) return;
    set({ turnPass: { ...get().turnPass, [game]: { ...current, state } } });
    persistSoon(SETTING_KEYS.gamePass, () => passesOf(get()));
  },

  setAutoMove(autoMove) {
    set({ autoMove });
    persist(SETTING_KEYS.games, prefsOf(get()));
  },

  setSounds(sounds) {
    set({ sounds });
    persist(SETTING_KEYS.games, prefsOf(get()));
  },

  record(game, mode, won) {
    set({ stats: recordResult(get().stats, game, mode, won) });
    persist(SETTING_KEYS.games, prefsOf(get()));
  },
}));
