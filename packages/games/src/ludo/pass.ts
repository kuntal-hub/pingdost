// Ludo in pass and play: 2–4 people share one device. Player 1 picks a colour, the others take the
// next corners (`colorsFor`), and the state's seats follow the board's colour order, so names go
// by colour, never by seat number. Saved on the device; no result is kept.
import { LUDO_COLORS, type LudoColor } from './board';
import {
  colorsFor,
  DEFAULT_LUDO_SETTINGS,
  normalizeLudoSettings,
  setupLudo,
  type LudoSettings,
  type LudoState,
} from './rules';
import { restoreLudoState } from './solo';
import { normalizePassNames, passName } from '../core/turn-pass';

export interface LudoPassOptions {
  players: number;
  /** Player 1's colour. */
  color: LudoColor;
  /** Player 1 first; four entries, blank for "Player N". */
  names: string[];
  settings: LudoSettings;
}

export interface LudoPassGame {
  version: 1;
  game: 'ludo';
  mode: 'pass';
  options: LudoPassOptions;
  /** The player who rolled first (Play again lets the next one start). */
  first: number;
  state: LudoState;
  startedAt: number;
}

export const DEFAULT_LUDO_PASS: LudoPassOptions = {
  players: 2,
  color: 'red',
  names: normalizePassNames([]),
  settings: DEFAULT_LUDO_SETTINGS,
};

/** Each player's colour: index = player number (Player 1 first). */
export function ludoPassColors(options: Pick<LudoPassOptions, 'players' | 'color'>): LudoColor[] {
  return colorsFor(options.players, options.color);
}

export function normalizeLudoPassOptions(raw: unknown): LudoPassOptions {
  const value = (typeof raw === 'object' && raw !== null ? raw : {}) as Record<string, unknown>;
  const players =
    typeof value.players === 'number' && Number.isInteger(value.players)
      ? Math.min(4, Math.max(2, value.players))
      : 2;
  const color = LUDO_COLORS.includes(value.color as LudoColor) ? (value.color as LudoColor) : 'red';
  return {
    players,
    color,
    names: normalizePassNames(value.names),
    settings: normalizeLudoSettings(value.settings),
  };
}

/** A new game; player `first` (mod the count) rolls first. */
export function createLudoPass(options: LudoPassOptions, now: number, first = 0): LudoPassGame {
  const normalized = normalizeLudoPassOptions(options);
  const colors = ludoPassColors(normalized);
  const starter = ((first % colors.length) + colors.length) % colors.length;
  return {
    version: 1,
    game: 'ludo',
    mode: 'pass',
    options: normalized,
    first: starter,
    state: setupLudo(colors, normalized.settings, colors[starter]),
    startedAt: now,
  };
}

/** A saved game read back, or null if it is not a playable pass-and-play Ludo game. */
export function restoreLudoPass(raw: unknown): LudoPassGame | null {
  if (typeof raw !== 'object' || raw === null) return null;
  const game = raw as Partial<LudoPassGame>;
  if (game.version !== 1 || game.game !== 'ludo' || game.mode !== 'pass') return null;
  const state = restoreLudoState(game.state);
  if (!state) return null;
  const options = normalizeLudoPassOptions(game.options);
  // The names follow the colours: a save whose colours don't match its options is dropped.
  const colors = ludoPassColors(options);
  const inGame = state.players.map((player) => player.color);
  if (inGame.length !== colors.length || !colors.every((color) => inGame.includes(color))) {
    return null;
  }
  return {
    version: 1,
    game: 'ludo',
    mode: 'pass',
    options,
    first: Number.isInteger(game.first) ? game.first! % colors.length : 0,
    state,
    startedAt: typeof game.startedAt === 'number' ? game.startedAt : 0,
  };
}

/** The player number (0 = Player 1) of a seat. */
export function ludoPassPlayer(
  game: Pick<LudoPassGame, 'options' | 'state'>,
  seat: number,
): number {
  const color = game.state.players[seat]?.color;
  return color ? ludoPassColors(game.options).indexOf(color) : -1;
}

export function ludoPassName(game: Pick<LudoPassGame, 'options' | 'state'>, seat: number): string {
  return passName(game.options.names, Math.max(0, ludoPassPlayer(game, seat)));
}
