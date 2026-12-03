// Board-game colors (ADR 0049). Like avatars, players keep their color whatever scheme is on,
// so "you are yellow" means the same on every screen. Only light and dark differ.

/** Player colors in turn order (clockwise from the bottom left, as in Ludo). */
export const gamePlayerColors = ['red', 'green', 'yellow', 'blue'] as const;
export type GamePlayerColor = (typeof gamePlayerColors)[number];

/** A second cue next to the color, for color-blind players: drawn on every piece and base. */
export const gamePlayerShapes: Record<
  GamePlayerColor,
  'circle' | 'square' | 'triangle' | 'diamond'
> = {
  red: 'circle',
  green: 'square',
  yellow: 'triangle',
  blue: 'diamond',
};

export interface GamePlayerLook {
  /** The piece and the colored squares of the board. */
  fill: string;
  /** The lit side of a piece or die (gradients, ADR 0050). */
  light: string;
  /** The shaded side of a piece or die. */
  dark: string;
  /** The piece's edge: readable (3:1) on board cells and on the app's surfaces. */
  ring: string;
  /** The shape glyph drawn on `fill`. */
  on: string;
  /** The tinted yard (base) behind waiting pieces. */
  soft: string;
}

export interface GameBoardColors {
  /** Behind the cells. */
  board: string;
  /** A plain track cell. */
  cell: string;
  /** Cell borders and the star outlines. */
  line: string;
  players: Record<GamePlayerColor, GamePlayerLook>;
  /** Phase 43: the second cell color of a checkered board (Snakes and Ladders). */
  cellAlt: string;
  /** Square numbers and other small text on cells (4.5:1 on both cell colors). */
  label: string;
  /** The Connect Four frame around the holes (the holes show `board`). */
  frame: string;
  /** Ladders, readable on both cell colors. */
  ladder: string;
  /** Snakes, each readable on both cell colors. */
  snakes: readonly [string, string, string];
  /**
   * Snakes and Ladders: the finishing square (100), which stands out from the cells and keeps
   * every piece's edge readable, and the trophy, number and frame drawn on it (4.5:1).
   */
  goal: string;
  goalInk: string;
  /** Dots and Boxes: the dots, and lines not drawn yet (hints). */
  dot: string;
  /** Phase 44. */
  chess: ChessColors;
  /** Phase 45: playing cards (the same in light and dark, like real cards). */
  cards: CardColors;
  /** Phase 47: the poker table (the same in light and dark). */
  felt: FeltColors;
}

export interface FeltColors {
  /** The table's cloth, and its rim. */
  cloth: string;
  rim: string;
  /** Text on the cloth (the pot, the hand's line). */
  ink: string;
  /** Chips drawn on the cloth, and the dealer button. */
  chip: string;
  /** An empty spot for a shared card not dealt yet. */
  slot: string;
  /**
   * The card tables in 3D (CHANGES 2026-11-22): the cloth lit in the middle and darker at the
   * edges, a wooden rail (light to dark, and its front edge), the fine line round the cloth, the
   * shadow under the table, a seat's name plate, and the glow round whoever plays now.
   */
  clothLight: string;
  clothDark: string;
  rail: string;
  railLight: string;
  railDark: string;
  line: string;
  shadow: string;
  seat: string;
  glow: string;
}

const FELT: FeltColors = {
  cloth: '#14633F',
  rim: '#0B3D26',
  ink: '#F2F7F4',
  chip: '#F5C542',
  slot: 'rgba(255, 255, 255, 0.28)',
  clothLight: '#1C7A4E',
  clothDark: '#0D4A2E',
  rail: '#6B3F1F',
  railLight: '#9A6236',
  railDark: '#3A200C',
  line: 'rgba(255, 255, 255, 0.16)',
  shadow: 'rgba(0, 0, 0, 0.35)',
  seat: '#0B2A1B',
  glow: '#F5C542',
};

export interface CardColors {
  /** The back of a card, and the ring drawn on it. */
  back: string;
  pattern: string;
  /** The white edge around every card. */
  edge: string;
  /** A wild card's face. */
  wild: string;
  /** The lighter disc in the middle of a face. */
  shine: string;
  /** Phase 46: the face of a playing card, and its red and black suits. */
  face: string;
  red: string;
  black: string;
  /**
   * Cards in 3D (CHANGES 2026-11-22): the card's side showing under it (thickness), the light
   * across its top, its shadow on the table, the back's lighter diamonds, and the outline of a
   * card that takes the trick.
   */
  side: string;
  gloss: string;
  shadow: string;
  backLight: string;
  win: string;
}

const CARDS: CardColors = {
  back: '#273041',
  pattern: '#5B6B86',
  edge: '#F4F6FA',
  wild: '#1B1F27',
  shine: 'rgba(255, 255, 255, 0.22)',
  face: '#FFFFFF',
  red: '#C8141C',
  black: '#16191F',
  side: '#B9C1CE',
  gloss: 'rgba(255, 255, 255, 0.55)',
  shadow: 'rgba(0, 0, 0, 0.38)',
  backLight: '#34405A',
  win: '#F5C542',
};

/** One side's pieces, turned wood lit from the upper left (the 3D set, CHANGES 2026-12-02). */
export interface ChessPieceLook {
  /** The body's middle tone (black's stands out from the dark squares). */
  fill: string;
  /** The lit and the shaded side of a turned body. */
  light: string;
  dark: string;
  /** The lit top of a disc. */
  top: string;
  /** The outline: readable (3:1) on both square colors. */
  edge: string;
  /** Inner lines and the eye. */
  detail: string;
}

export interface ChessColors {
  light: string;
  dark: string;
  /** Wood grain over the squares, and the lacquer's sheen across the board (with alpha). */
  grain: string;
  sheen: string;
  /** The wooden frame (lit at the top, shaded at the bottom), its front edge, and the fine line round the squares. */
  frame: string;
  frameLight: string;
  frameDark: string;
  frameEdge: string;
  inlay: string;
  /** File and rank letters on the frame (4.5:1 on all three frame colors). */
  coord: string;
  /** Tints over a square (with alpha): the last move, the picked piece, a legal target, check. */
  lastMove: string;
  selected: string;
  hint: string;
  check: string;
  /** The outline of the square under a dragged piece. */
  target: string;
  /** A piece's shadow on its square, and the ring where a piece is taken. */
  shadow: string;
  burst: string;
  white: ChessPieceLook;
  black: ChessPieceLook;
}

// A walnut and maple board with boxwood and ebony pieces: the same in light and dark mode, like
// a real set (and like the cards and the felt).
const CHESS: ChessColors = {
  light: '#EBD2A8',
  dark: '#A97A50',
  grain: 'rgba(96, 56, 22, 0.13)',
  sheen: 'rgba(255, 255, 255, 0.18)',
  frame: '#5A3820',
  frameLight: '#7B5130',
  frameDark: '#3A2213',
  frameEdge: '#26150A',
  inlay: 'rgba(255, 224, 170, 0.45)',
  coord: '#F6E7C8',
  lastMove: 'rgba(255, 206, 64, 0.45)',
  selected: 'rgba(255, 240, 150, 0.6)',
  hint: 'rgba(48, 28, 10, 0.34)',
  check: 'rgba(235, 30, 30, 0.95)',
  target: 'rgba(255, 255, 255, 0.9)',
  shadow: 'rgba(24, 12, 4, 0.5)',
  burst: '#FFD34D',
  white: {
    fill: '#EADBC0',
    light: '#FFF9EE',
    dark: '#B4946A',
    top: '#FFFBF4',
    edge: '#3A2614',
    detail: '#5A3F24',
  },
  black: {
    fill: '#2B211C',
    light: '#6E5D52',
    dark: '#0E0A08',
    top: '#4D403A',
    edge: '#0C0806',
    detail: '#D9C6B0',
  },
};

// Vivid, Ludo-style colors (the user's list, ADR 0050).
const LIGHT: GameBoardColors = {
  board: '#E7EDF5',
  cell: '#FFFFFF',
  line: '#C2CCD9',
  players: {
    red: {
      fill: '#EF2B2D',
      light: '#FF7B6E',
      dark: '#A3131A',
      ring: '#8A1015',
      on: '#FFFFFF',
      soft: '#FFD6D3',
    },
    green: {
      fill: '#12A84A',
      light: '#5EE08C',
      dark: '#0A6B2E',
      ring: '#0B5A26',
      on: '#FFFFFF',
      soft: '#CDF3DA',
    },
    yellow: {
      fill: '#FFC20E',
      light: '#FFE477',
      dark: '#C78A00',
      ring: '#7A5400',
      on: '#3A2900',
      soft: '#FFF0B3',
    },
    blue: {
      fill: '#1877F2',
      light: '#6FB2FF',
      dark: '#0B4AA8',
      ring: '#0A3F8F',
      on: '#FFFFFF',
      soft: '#D2E5FF',
    },
  },
  cellAlt: '#EEF3FA',
  label: '#5B6778',
  frame: '#2457D6',
  ladder: '#93520F',
  snakes: ['#0B8A5F', '#8B3FD9', '#D44A12'],
  goal: '#FFD54A',
  goalInk: '#5A3E00',
  dot: '#334155',
  chess: CHESS,
  cards: CARDS,
  felt: FELT,
};

const DARK: GameBoardColors = {
  board: '#0D1117',
  cell: '#1A2029',
  line: '#313B48',
  players: {
    red: {
      fill: '#FF4545',
      light: '#FF8F85',
      dark: '#B3161C',
      ring: '#FF9A94',
      on: '#2A0605',
      soft: '#3D1A1B',
    },
    green: {
      fill: '#22C55E',
      light: '#7CF0A6',
      dark: '#11803A',
      ring: '#8AE6A3',
      on: '#04210D',
      soft: '#15331F',
    },
    yellow: {
      fill: '#FFCB2E',
      light: '#FFE58A',
      dark: '#C99300',
      ring: '#FFE08A',
      on: '#2E2000',
      soft: '#3B3115',
    },
    blue: {
      fill: '#3B8BFF',
      light: '#8EC2FF',
      dark: '#1557C0',
      ring: '#9CCBFF',
      on: '#03182E',
      soft: '#142B47',
    },
  },
  cellAlt: '#232B37',
  label: '#9AA7B8',
  frame: '#3A64C8',
  ladder: '#E0A458',
  snakes: ['#34D399', '#C084FC', '#FB923C'],
  goal: '#4A3A0E',
  goalInk: '#FFD54A',
  dot: '#CBD5E1',
  chess: CHESS,
  cards: CARDS,
  felt: FELT,
};

/** The board and player colors for light or dark mode. */
export function gameBoardColors(dark: boolean): GameBoardColors {
  return dark ? DARK : LIGHT;
}
