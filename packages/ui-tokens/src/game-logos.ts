// Colorful game logos for the Games screens (both apps draw them from this data, so they look
// the same everywhere). Each logo is a rounded tile with its own gradient and a few shapes on a
// 48 by 48 grid: no text and no filters, so react-native-svg and the browser draw them alike.
// Shapes marked `shadow` get a soft copy drawn first, 1.5 units lower, for a little depth.
// The tiles keep their colors in light and dark themes, like the players' colors.

/** One shape of a logo, in SVG terms on the 48 by 48 grid. */
export type GameLogoShape =
  | {
      kind: 'rect';
      x: number;
      y: number;
      w: number;
      h: number;
      r?: number;
      fill?: string;
      stroke?: string;
      strokeWidth?: number;
      transform?: string;
      shadow?: boolean;
    }
  | {
      kind: 'circle';
      cx: number;
      cy: number;
      r: number;
      fill?: string;
      stroke?: string;
      strokeWidth?: number;
      dash?: string;
      shadow?: boolean;
    }
  | {
      kind: 'path';
      d: string;
      fill?: string;
      stroke?: string;
      strokeWidth?: number;
      transform?: string;
      shadow?: boolean;
    };

export interface GameLogo {
  /** The tile's gradient, top left to bottom right. */
  tile: readonly [string, string];
  shapes: readonly GameLogoShape[];
}

/** The keys the game catalog uses (`CatalogEntry.icon` in @pingdost/games). */
export type GameLogoKey =
  | 'dice'
  | 'grid'
  | 'circles'
  | 'dots'
  | 'ladder'
  | 'chess'
  | 'cards'
  | 'spade'
  | 'chips'
  | 'diamond';

export const GAME_LOGO_SIZE = 48;
/** The tile's corner radius on the 48 grid. */
export const GAME_LOGO_RADIUS = 12;
/** The soft shadow under shapes marked `shadow`. */
export const GAME_LOGO_SHADOW = 'rgba(15, 23, 42, 0.28)';
/** The light sheen over the tile's top half. */
export const GAME_LOGO_SHEEN = {
  d: 'M0,12 A12,12 0 0 1 12,0 H36 A12,12 0 0 1 48,12 V19 C34,25 14,25 0,19 Z',
  fill: 'rgba(255, 255, 255, 0.16)',
} as const;

const WHITE = '#FFFFFF';
const INK = '#0F172A';

/** An X centered at (x, y), `h` from the center to each arm's end. */
const cross = (x: number, y: number, h: number) =>
  `M${x - h},${y - h}L${x + h},${y + h}M${x + h},${y - h}L${x - h},${y + h}`;

const SPADE =
  'M24,11 C24,11 14.5,19 14.5,24.5 C14.5,28.6 18.6,30.6 22,28.4 C21.6,31.4 20.6,33.4 19,34.6 H29 C27.4,33.4 26.4,31.4 26,28.4 C29.4,30.6 33.5,28.6 33.5,24.5 C33.5,19 24,11 24,11 Z';
const DIAMOND = 'M24,12 L31.5,24 L24,36 L16.5,24 Z';

export const GAME_LOGOS: Record<GameLogoKey, GameLogo> = {
  // Ludo: the board's four yards and the home triangles in the middle.
  dice: {
    tile: ['#FFFFFF', '#DCE3EE'],
    shapes: [
      { kind: 'rect', x: 5, y: 5, w: 15, h: 15, r: 4, fill: '#EF4444', shadow: true },
      { kind: 'rect', x: 28, y: 5, w: 15, h: 15, r: 4, fill: '#22C55E', shadow: true },
      { kind: 'rect', x: 28, y: 28, w: 15, h: 15, r: 4, fill: '#FACC15', shadow: true },
      { kind: 'rect', x: 5, y: 28, w: 15, h: 15, r: 4, fill: '#3B82F6', shadow: true },
      { kind: 'circle', cx: 12.5, cy: 12.5, r: 4.2, fill: WHITE },
      { kind: 'circle', cx: 35.5, cy: 12.5, r: 4.2, fill: WHITE },
      { kind: 'circle', cx: 35.5, cy: 35.5, r: 4.2, fill: WHITE },
      { kind: 'circle', cx: 12.5, cy: 35.5, r: 4.2, fill: WHITE },
      { kind: 'circle', cx: 12.5, cy: 12.5, r: 2.2, fill: '#B91C1C' },
      { kind: 'circle', cx: 35.5, cy: 12.5, r: 2.2, fill: '#15803D' },
      { kind: 'circle', cx: 35.5, cy: 35.5, r: 2.2, fill: '#CA8A04' },
      { kind: 'circle', cx: 12.5, cy: 35.5, r: 2.2, fill: '#1D4ED8' },
      { kind: 'path', d: 'M20,20 L28,20 L24,24 Z', fill: '#22C55E' },
      { kind: 'path', d: 'M28,20 L28,28 L24,24 Z', fill: '#FACC15' },
      { kind: 'path', d: 'M28,28 L20,28 L24,24 Z', fill: '#3B82F6' },
      { kind: 'path', d: 'M20,28 L20,20 L24,24 Z', fill: '#EF4444' },
    ],
  },
  // Tic-Tac-Toe: a white grid with coral Xs and golden Os.
  grid: {
    tile: ['#818CF8', '#4338CA'],
    shapes: [
      {
        kind: 'path',
        d: 'M18.7,9 V39 M29.3,9 V39 M9,18.7 H39 M9,29.3 H39',
        stroke: 'rgba(255, 255, 255, 0.55)',
        strokeWidth: 2.2,
      },
      { kind: 'path', d: cross(24, 24, 3.4), stroke: '#FB7185', strokeWidth: 3.4, shadow: true },
      {
        kind: 'path',
        d: cross(13.4, 34.6, 3.4),
        stroke: '#FB7185',
        strokeWidth: 3.4,
        shadow: true,
      },
      {
        kind: 'circle',
        cx: 13.4,
        cy: 13.4,
        r: 3.5,
        stroke: '#FDE047',
        strokeWidth: 3,
        shadow: true,
      },
      { kind: 'circle', cx: 34.6, cy: 24, r: 3.5, stroke: '#FDE047', strokeWidth: 3, shadow: true },
      {
        kind: 'path',
        d: cross(34.6, 13.4, 3.4),
        stroke: '#FB7185',
        strokeWidth: 3.4,
        shadow: true,
      },
    ],
  },
  // Connect Four: a blue rack with red and yellow discs, four red on the diagonal.
  circles: {
    tile: ['#38BDF8', '#1D4ED8'],
    shapes: [
      ...[10.5, 19.5].flatMap((cy) =>
        [10.5, 19.5].map((cx) => ({
          kind: 'circle' as const,
          cx,
          cy,
          r: 3.7,
          fill: 'rgba(15, 23, 42, 0.35)',
        })),
      ),
      { kind: 'circle', cx: 28.5, cy: 10.5, r: 3.7, fill: 'rgba(15, 23, 42, 0.35)' },
      ...(
        [
          [10.5, 37.5, 'r'],
          [19.5, 37.5, 'y'],
          [28.5, 37.5, 'y'],
          [37.5, 37.5, 'y'],
          [10.5, 28.5, 'y'],
          [19.5, 28.5, 'r'],
          [28.5, 28.5, 'y'],
          [37.5, 28.5, 'r'],
          [28.5, 19.5, 'r'],
          [37.5, 19.5, 'y'],
          [37.5, 10.5, 'r'],
        ] as const
      ).flatMap(([cx, cy, c]) => [
        {
          kind: 'circle' as const,
          cx,
          cy,
          r: 3.9,
          fill: c === 'r' ? '#EF4444' : '#FACC15',
          shadow: true,
        },
        {
          kind: 'circle' as const,
          cx,
          cy,
          r: 2.2,
          stroke: c === 'r' ? '#FCA5A5' : '#FEF08A',
          strokeWidth: 1,
        },
      ]),
    ],
  },
  // Dots and Boxes: a grid of dots, two boxes claimed in color, lines drawn between.
  dots: {
    tile: ['#2DD4BF', '#0F766E'],
    shapes: [
      { kind: 'rect', x: 11, y: 11, w: 13, h: 13, r: 2, fill: '#FDE68A' },
      { kind: 'rect', x: 24, y: 24, w: 13, h: 13, r: 2, fill: '#FDA4AF' },
      { kind: 'path', d: 'M17.5,14.2 L20.8,20 H14.2 Z', fill: '#D97706' },
      { kind: 'circle', cx: 30.5, cy: 30.5, r: 2.8, fill: '#E11D48' },
      {
        kind: 'path',
        d: 'M11,11 H24 V24 H11 Z M24,24 H37 V37 H24 Z M24,11 H37 M11,24 V37',
        stroke: WHITE,
        strokeWidth: 2.6,
        shadow: true,
      },
      ...[11, 24, 37].flatMap((cy) =>
        [11, 24, 37].map((cx) => ({ kind: 'circle' as const, cx, cy, r: 2.6, fill: INK })),
      ),
    ],
  },
  // Snakes and Ladders: a cream ladder and a green snake on a sunny tile.
  ladder: {
    tile: ['#FCD34D', '#F97316'],
    shapes: [
      {
        kind: 'path',
        d: 'M9,42 L17,6 M18,42 L26,6 M10.8,34 H19.8 M12.6,26 H21.6 M14.4,18 H23.4 M16.2,10 H25.2',
        stroke: '#FFF7ED',
        strokeWidth: 2.8,
        shadow: true,
      },
      {
        kind: 'path',
        d: 'M37,9 C28,12 43,19 34,24 C25,29 41,35 31,41',
        stroke: '#15803D',
        strokeWidth: 6,
        shadow: true,
      },
      {
        kind: 'path',
        d: 'M37,9 C28,12 43,19 34,24 C25,29 41,35 31,41',
        stroke: '#4ADE80',
        strokeWidth: 2,
      },
      {
        kind: 'path',
        d: 'M39.5,8.6 l3,0.6 l-1.2,0.8 m1.2,-0.8 l-0.8,1.4',
        stroke: '#DC2626',
        strokeWidth: 0.9,
      },
      { kind: 'circle', cx: 37.2, cy: 8.8, r: 3.6, fill: '#15803D' },
      { kind: 'circle', cx: 38.2, cy: 7.8, r: 1.1, fill: WHITE },
      { kind: 'circle', cx: 38.4, cy: 7.7, r: 0.5, fill: INK },
    ],
  },
  // Chess: a white knight on a purple tile.
  chess: {
    tile: ['#C084FC', '#6D28D9'],
    shapes: [
      {
        kind: 'path',
        d: 'M15,41 H33 V37.5 C33,36 32,35 30.6,35 C30.2,30.5 32.6,27.2 33.6,22.6 C35,16 31.4,9.8 24.6,8.6 L22.6,5.4 L20.8,9.4 C16.6,11.4 13.2,16 12.6,20.4 C12.4,21.8 13.4,23 14.8,22.8 L18.6,21.6 C19.6,21.3 20.6,20.8 21.4,20.1 C21.8,22.6 20.2,24.6 18.6,26.6 C16.6,29.2 16.4,32.2 17.4,35 C16,35 15,36 15,37.5 Z',
        fill: WHITE,
        shadow: true,
      },
      { kind: 'circle', cx: 22.4, cy: 13.6, r: 1.3, fill: '#6D28D9' },
      { kind: 'path', d: 'M24.6,8.6 C28,10.6 30,14.6 29,19', stroke: '#E9D5FF', strokeWidth: 1.2 },
      { kind: 'rect', x: 15, y: 37, w: 18, h: 2, r: 1, fill: '#E9D5FF' },
    ],
  },
  // Last Card: a fan of bright cards.
  cards: {
    tile: ['#F472B6', '#BE185D'],
    shapes: [
      ...(
        [
          [-22, '#FACC15'],
          [0, '#22C55E'],
          [22, '#3B82F6'],
        ] as const
      ).flatMap(([angle, color]) => [
        {
          kind: 'rect' as const,
          x: 16,
          y: 9,
          w: 16,
          h: 24,
          r: 3,
          fill: color,
          stroke: WHITE,
          strokeWidth: 2,
          transform: `rotate(${angle} 24 40)`,
          shadow: true,
        },
        {
          kind: 'path' as const,
          d: 'M24,14.5 C29.5,14.5 30,21 27,25 C24,29 18.5,28.5 18.5,24 C18.5,19 21,14.5 24,14.5 Z',
          fill: 'rgba(255, 255, 255, 0.85)',
          transform: `rotate(${angle} 24 40)`,
        },
      ]),
    ],
  },
  // Call Bridge: a card with a big spade over a second card, on a deep blue tile.
  spade: {
    tile: ['#60A5FA', '#1E3A8A'],
    shapes: [
      {
        kind: 'rect',
        x: 13,
        y: 8,
        w: 22,
        h: 32,
        r: 3.5,
        fill: '#E2E8F0',
        transform: 'rotate(-14 24 24)',
        shadow: true,
      },
      {
        kind: 'rect',
        x: 13,
        y: 8,
        w: 22,
        h: 32,
        r: 3.5,
        fill: WHITE,
        transform: 'rotate(8 24 24)',
        shadow: true,
      },
      { kind: 'path', d: SPADE, fill: INK, transform: 'rotate(8 24 24)' },
    ],
  },
  // Poker: two play chips on green felt.
  chips: {
    tile: ['#4ADE80', '#15803D'],
    shapes: [
      { kind: 'circle', cx: 31, cy: 17, r: 10, fill: '#2563EB', shadow: true },
      { kind: 'circle', cx: 31, cy: 17, r: 8.4, stroke: WHITE, strokeWidth: 2.6, dash: '3.3 3.3' },
      { kind: 'circle', cx: 31, cy: 17, r: 5, fill: '#93C5FD' },
      { kind: 'circle', cx: 20, cy: 29, r: 12, fill: '#DC2626', shadow: true },
      { kind: 'circle', cx: 20, cy: 29, r: 10, stroke: WHITE, strokeWidth: 3, dash: '3.9 3.95' },
      { kind: 'circle', cx: 20, cy: 29, r: 6, fill: '#FCA5A5' },
      { kind: 'circle', cx: 20, cy: 29, r: 6, stroke: WHITE, strokeWidth: 1 },
    ],
  },
  // 29: a red diamond card over a club card, on an amber tile.
  diamond: {
    tile: ['#FBBF24', '#C2410C'],
    shapes: [
      {
        kind: 'rect',
        x: 13,
        y: 8,
        w: 22,
        h: 32,
        r: 3.5,
        fill: '#F1F5F9',
        transform: 'rotate(-12 24 24)',
        shadow: true,
      },
      // A small club on the back card's uncovered left edge.
      { kind: 'circle', cx: 15.6, cy: 14.2, r: 1.9, fill: INK },
      { kind: 'circle', cx: 13.8, cy: 17, r: 1.9, fill: INK },
      { kind: 'circle', cx: 17.4, cy: 17, r: 1.9, fill: INK },
      { kind: 'path', d: 'M15.1,16 h1 l0.7,4.4 h-2.4 Z', fill: INK },
      {
        kind: 'rect',
        x: 13,
        y: 8,
        w: 22,
        h: 32,
        r: 3.5,
        fill: WHITE,
        transform: 'rotate(10 24 24)',
        shadow: true,
      },
      { kind: 'path', d: DIAMOND, fill: '#DC2626', transform: 'rotate(10 24 24)' },
    ],
  },
};

/** `rgba(r, g, b, a)` as a hex color and its opacity; other colors pass through. */
function splitColor(color: string): { color: string; opacity?: number } {
  const match = /^rgba\(\s*(\d+)\s*,\s*(\d+)\s*,\s*(\d+)\s*,\s*([\d.]+)\s*\)$/.exec(color);
  if (!match) return { color };
  const hex = match
    .slice(1, 4)
    .map((part) => Number(part).toString(16).padStart(2, '0'))
    .join('');
  return { color: `#${hex.toUpperCase()}`, opacity: Number(match[4]) };
}

/** The fill and stroke attributes, with rgba() split into color and opacity. */
function paintOf(kind: 'fill' | 'stroke', color: string | undefined): string {
  if (!color) return kind === 'fill' ? ' fill="none"' : '';
  if (color === 'none') return ` ${kind}="none"`;
  const split = splitColor(color);
  return (
    ` ${kind}="${split.color}"` +
    (split.opacity === undefined ? '' : ` ${kind}-opacity="${split.opacity}"`)
  );
}

function shapeSvg(shape: GameLogoShape, shadow: boolean): string {
  const fill = shadow ? (shape.fill ? GAME_LOGO_SHADOW : undefined) : shape.fill;
  const stroke = shadow ? (shape.stroke ? GAME_LOGO_SHADOW : undefined) : shape.stroke;
  const paint =
    paintOf('fill', fill) +
    paintOf('stroke', stroke) +
    (shape.strokeWidth === undefined ? '' : ` stroke-width="${shape.strokeWidth}"`) +
    ' stroke-linecap="round" stroke-linejoin="round"';
  const move = shadow ? 'translate(0 1.5) ' : '';
  const transform = (extra: string | undefined) => {
    const value = `${move}${extra ?? ''}`.trim();
    return value ? ` transform="${value}"` : '';
  };
  switch (shape.kind) {
    case 'rect':
      return (
        `<rect x="${shape.x}" y="${shape.y}" width="${shape.w}" height="${shape.h}" ` +
        `rx="${shape.r ?? 0}"${transform(shape.transform)}${paint}/>`
      );
    case 'circle':
      return (
        `<circle cx="${shape.cx}" cy="${shape.cy + (shadow ? 1.5 : 0)}" r="${shape.r}"` +
        `${shape.dash ? ` stroke-dasharray="${shape.dash}"` : ''}${paint}/>`
      );
    case 'path':
      return `<path d="${shape.d}"${transform(shape.transform)}${paint}/>`;
  }
}

/**
 * A logo as a standalone SVG document on its 48 by 48 grid: the same drawing as the apps'
 * components (tile gradient, rounded clip, shadows, sheen). The phone hands it to its image
 * loader, which draws it away from the UI thread and keeps it in memory (CHANGES 2026-12-12).
 */
export function gameLogoSvg(key: GameLogoKey): string {
  const art = GAME_LOGOS[key];
  const shapes = art.shapes
    .map((shape) => (shape.shadow ? shapeSvg(shape, true) : '') + shapeSvg(shape, false))
    .join('');
  return (
    `<svg xmlns="http://www.w3.org/2000/svg" width="${GAME_LOGO_SIZE}" height="${GAME_LOGO_SIZE}" ` +
    `viewBox="0 0 ${GAME_LOGO_SIZE} ${GAME_LOGO_SIZE}">` +
    `<defs><linearGradient id="tile" x1="0" y1="0" x2="1" y2="1">` +
    `<stop offset="0" stop-color="${art.tile[0]}"/><stop offset="1" stop-color="${art.tile[1]}"/>` +
    `</linearGradient><clipPath id="clip"><rect width="${GAME_LOGO_SIZE}" height="${GAME_LOGO_SIZE}" ` +
    `rx="${GAME_LOGO_RADIUS}"/></clipPath></defs>` +
    `<g clip-path="url(#clip)"><rect width="${GAME_LOGO_SIZE}" height="${GAME_LOGO_SIZE}" fill="url(#tile)"/>` +
    shapes +
    `<path d="${GAME_LOGO_SHEEN.d}"${paintOf('fill', GAME_LOGO_SHEEN.fill)}/></g></svg>`
  );
}
