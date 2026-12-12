// Pass and play: several people share one device and take turns on it (no computer players, no
// network). Only games where nothing is hidden (`passAndPlay` in the catalog). A game is saved on
// the device like a solo game, but keeps no result: the device can't know which player owns it.
import { GAME_CATALOG } from './catalog';
import { cryptoRandom, type Random } from './random';
import type { AnyTurnRules, TurnCore, TurnGameId } from './turn';
import type { SeatKind } from './types';

export type PassGameId =
  'ludo' | 'tic-tac-toe' | 'connect-four' | 'dots-and-boxes' | 'snakes-and-ladders' | 'chess';

/** The pass-and-play games, in catalog order. */
export const PASS_GAME_IDS = GAME_CATALOG.filter((entry) => entry.passAndPlay).map(
  (entry) => entry.id,
) as readonly PassGameId[];

/** A name is cut to this many characters (code points, so an emoji is never split). */
export const PASS_NAME_MAX = 20;
/** The most players any pass-and-play game seats: the names list always has this many. */
export const PASS_MAX_PLAYERS = 4;

export function isPassGame(id: string): id is PassGameId {
  return GAME_CATALOG.some((entry) => entry.id === id && entry.passAndPlay);
}

export function cleanPassName(raw: unknown): string {
  if (typeof raw !== 'string') return '';
  return Array.from(raw.trim()).slice(0, PASS_NAME_MAX).join('').trim();
}

/** Always `PASS_MAX_PLAYERS` entries; blank ones show as "Player N". */
export function normalizePassNames(raw: unknown): string[] {
  const list = Array.isArray(raw) ? (raw as unknown[]) : [];
  return Array.from({ length: PASS_MAX_PLAYERS }, (_, i) => cleanPassName(list[i]));
}

/** A player's name as shown: what was typed, else "Player 1", "Player 2", … */
export function passName(names: readonly string[], index: number): string {
  const name = names[index]?.trim();
  return name ? name : `Player ${index + 1}`;
}

export function passSeats(count: number): SeatKind[] {
  return Array.from({ length: count }, () => 'player');
}

function listNames(names: string[]): string {
  if (names.length <= 1) return names.join('');
  return `${names.slice(0, -1).join(', ')} and ${names[names.length - 1]}`;
}

/** "Pass and play with Asha and Ravi · Ravi's turn": an unfinished game on the Games tab. */
export function passSummary(names: readonly string[], players: number, current: number): string {
  const all = Array.from({ length: players }, (_, i) => passName(names, i));
  return `Pass and play with ${listNames(all)} · ${passName(names, current)}'s turn`;
}

export interface TurnPassOptions {
  players: number;
  /** Player 1 first; `PASS_MAX_PLAYERS` entries, blank for "Player N". */
  names: string[];
  settings: unknown;
}

export interface TurnPassGame {
  version: 1;
  game: TurnGameId;
  mode: 'pass';
  options: TurnPassOptions;
  /** The player who moved first (Play again lets the next one start). */
  first: number;
  state: TurnCore;
  startedAt: number;
}

export function defaultTurnPassOptions(rules: AnyTurnRules): TurnPassOptions {
  return {
    players: rules.minPlayers,
    names: normalizePassNames([]),
    settings: rules.defaultSettings,
  };
}

export function normalizeTurnPassOptions(rules: AnyTurnRules, raw: unknown): TurnPassOptions {
  const value = (typeof raw === 'object' && raw !== null ? raw : {}) as Record<string, unknown>;
  const players =
    typeof value.players === 'number' && Number.isInteger(value.players)
      ? Math.min(rules.maxPlayers, Math.max(rules.minPlayers, value.players))
      : rules.minPlayers;
  return {
    players,
    names: normalizePassNames(value.names),
    settings: rules.normalizeSettings(value.settings),
  };
}

/** A new game; player `first` (mod the count) moves first, and in Chess plays White. */
export function createTurnPass(
  rules: AnyTurnRules,
  options: TurnPassOptions,
  now: number,
  first = 0,
  random: Random = cryptoRandom(),
): TurnPassGame {
  if (!isPassGame(rules.id)) throw new Error(`${rules.id} has no pass and play`);
  const normalized = normalizeTurnPassOptions(rules, options);
  const count = normalized.players;
  const starter = ((first % count) + count) % count;
  const state = rules.setup(count, normalized.settings, starter);
  return {
    version: 1,
    game: rules.id,
    mode: 'pass',
    options: normalized,
    first: starter,
    state: rules.soloSetup ? rules.soloSetup(state, random) : state,
    startedAt: now,
  };
}

/** A saved game read back, or null if it is not a playable pass-and-play game of this kind. */
export function restoreTurnPass(rules: AnyTurnRules, raw: unknown): TurnPassGame | null {
  if (typeof raw !== 'object' || raw === null || !isPassGame(rules.id)) return null;
  const game = raw as Partial<TurnPassGame>;
  if (game.version !== 1 || game.game !== rules.id || game.mode !== 'pass') return null;
  const state = rules.restore(game.state);
  const options = normalizeTurnPassOptions(rules, game.options);
  if (!state || state.seats !== options.players) return null;
  return {
    version: 1,
    game: rules.id,
    mode: 'pass',
    options,
    first: Number.isInteger(game.first) ? game.first! % state.seats : 0,
    state,
    startedAt: typeof game.startedAt === 'number' ? game.startedAt : 0,
  };
}
