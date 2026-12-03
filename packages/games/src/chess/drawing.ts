// The chess set both apps draw (Phase 44; the 3D set, CHANGES 2026-12-02). The pieces are turned
// like a Staunton set and seen a little from above: each part is a solid of revolution drawn from
// its profile, with the top of a disc showing as an ellipse. The apps fill `body` parts with a
// gradient across them (lit from the upper left), `ball` parts with a round gradient, `top` faces
// with the lit color and `hollow` with the deepest shade; `line` and `dot` are details in the
// piece's detail color. Every piece fits a 100 by 100 box and stands near its bottom.
import { BISHOP, KING, KNIGHT, PAWN, QUEEN, ROOK } from './position';
import { seededRandom } from '../core/random';

export interface PieceShape {
  d: string;
  kind: 'body' | 'ball' | 'top' | 'hollow' | 'line' | 'dot';
}

export const PIECE_BOX = 100;
export const PIECE_EDGE_WIDTH = 1.6;
export const PIECE_LINE_WIDTH = 2;
/** The soft shadow a piece casts on its square (in the piece's box). */
export const PIECE_SHADOW = { cx: 50, cy: 89, rx: 34, ry: 10.5 } as const;
/**
 * Where a piece's box sits on its square, in squares: a little larger than the square and raised,
 * so the piece stands on the square and a tall one reaches into the square behind it.
 */
export const PIECE_FIT = { size: 1.08, left: -0.04, top: -0.1 } as const;

const CX = 50;
/** How much of a disc's top shows: the board is seen from above its front edge. */
const SQUASH = 0.3;
const n = (v: number) => Number(v.toFixed(2));

function ellipse(cx: number, cy: number, rx: number, ry: number): string {
  return `M ${n(cx - rx)} ${n(cy)} A ${n(rx)} ${n(ry)} 0 1 0 ${n(cx + rx)} ${n(cy)} A ${n(rx)} ${n(ry)} 0 1 0 ${n(cx - rx)} ${n(cy)} Z`;
}
const disc = (cy: number, r: number) => ellipse(CX, cy, r, r * SQUASH);
const ball = (cx: number, cy: number, r: number) => ellipse(cx, cy, r, r);

interface Turned {
  top: number;
  bottom: number;
  rTop: number;
  rBottom: number;
  /** The side's curve: its control point's distance from the axis (straight sides without). */
  bulge?: number;
  /** The top face shows (a ledge or the top of the piece). */
  face?: boolean;
}

/** A turned part: the front of its bottom edge, its sides, and the back of its top edge. */
function turned(t: Turned): PieceShape[] {
  const mid = (t.top + t.bottom) / 2;
  const side = (sign: 1 | -1, x: number, y: number) =>
    t.bulge === undefined
      ? `L ${n(x)} ${n(y)}`
      : `Q ${n(CX + sign * t.bulge)} ${n(mid)} ${n(x)} ${n(y)}`;
  const d = [
    `M ${n(CX - t.rBottom)} ${n(t.bottom)}`,
    `A ${n(t.rBottom)} ${n(t.rBottom * SQUASH)} 0 0 0 ${n(CX + t.rBottom)} ${n(t.bottom)}`,
    side(1, CX + t.rTop, t.top),
    `A ${n(t.rTop)} ${n(t.rTop * SQUASH)} 0 0 0 ${n(CX - t.rTop)} ${n(t.top)}`,
    side(-1, CX - t.rBottom, t.bottom),
    'Z',
  ].join(' ');
  const body: PieceShape = { kind: 'body', d };
  return t.face ? [body, { kind: 'top', d: disc(t.top, t.rTop) }] : [body];
}

/** The foot and the rounded moulding every piece stands on (its top is at 76). */
function base(r: number): PieceShape[] {
  return [
    ...turned({ top: 82, bottom: 89, rTop: r, rBottom: r + 1, face: true }),
    ...turned({ top: 76, bottom: 82, rTop: r - 5, rBottom: r - 2, bulge: r + 0.5, face: true }),
  ];
}

/** A dome rising `h` from a disc of radius `r` at `cy`. */
function dome(cy: number, r: number, h: number): string {
  const up = n(cy - h * 1.33);
  return `M ${n(CX - r)} ${n(cy)} C ${n(CX - r)} ${up} ${n(CX + r)} ${up} ${n(CX + r)} ${n(cy)} A ${n(r)} ${n(r * SQUASH)} 0 0 1 ${n(CX - r)} ${n(cy)} Z`;
}

/** Points round a rim (radius `r` at `cy`): the half behind the middle, or the half in front. */
function rim(cy: number, r: number, count: number, half: 'back' | 'front', start = 0) {
  const spots: { x: number; y: number; depth: number }[] = [];
  for (let i = 0; i < count; i++) {
    const angle = ((start + (i * 360) / count) * Math.PI) / 180;
    const depth = Math.sin(angle);
    if (depth < 0 === (half === 'back')) {
      spots.push({ x: CX + r * Math.cos(angle), y: cy + r * SQUASH * depth, depth });
    }
  }
  // Farthest first, so nearer ones cover them.
  return spots.sort((a, b) => a.depth - b.depth);
}

/** The rook's battlements: blocks standing on the rim of its top. */
function merlons(cy: number, r: number, height: number, half: 'back' | 'front'): PieceShape[] {
  return rim(cy, r, 6, half, 30).flatMap(({ x, y, depth }) => {
    const w = 7.5 + 3 * Math.abs(depth);
    const left = n(x - w / 2);
    const right = n(x + w / 2);
    const top = n(y - height);
    return [
      {
        kind: 'body',
        d: `M ${left} ${n(y)} L ${left} ${top} L ${right} ${top} L ${right} ${n(y)} Z`,
      },
      { kind: 'top', d: ellipse(x, y - height, w / 2, (w / 2) * SQUASH) },
    ] satisfies PieceShape[];
  });
}

/** The queen's coronet: small balls round the rim of her crown. */
function coronet(cy: number, r: number, size: number, half: 'back' | 'front'): PieceShape[] {
  return rim(cy, r, 10, half, 18).map(({ x, y }) => ({
    kind: 'ball',
    d: ball(x, y - size * 0.6, size),
  }));
}

const HORSE = [
  'M 32 72',
  'C 32.5 65 36 60 40.5 56.5',
  'C 35 57.5 28 58 22.5 56.5',
  'C 18 55.3 15 52.5 15 49',
  'C 15 46 16.5 43.5 19 41.5',
  'C 23.5 38 28 33.5 31.5 29.5',
  'C 34 26.5 36.5 24 38.5 22',
  'L 41 14.5',
  'L 45.5 22.5',
  'C 52 21.5 60 24.5 65 30',
  'C 70.5 36.5 73 46 72 55',
  'C 71 62 69.5 67.5 68 72',
  'A 18 5.4 0 0 1 32 72 Z',
].join(' ');

const MITRE =
  'M 50 17 C 58.5 22 63.5 31 62.5 38.5 C 61.8 43.5 57 46.5 50 46.5 C 43 46.5 38.2 43.5 37.5 38.5 C 36.5 31 41.5 22 50 17 Z';

const CROSS =
  'M 46.8 17 L 46.8 10.5 L 42 10.5 L 42 5.5 L 46.8 5.5 L 46.8 1.5 L 53.2 1.5 L 53.2 5.5 L 58 5.5 L 58 10.5 L 53.2 10.5 L 53.2 17 Z';

export const PIECE_SHAPES: Record<number, readonly PieceShape[]> = {
  [PAWN]: [
    ...base(26),
    ...turned({ top: 56, bottom: 77, rTop: 9.5, rBottom: 17, bulge: 10 }),
    ...turned({ top: 51, bottom: 56.5, rTop: 15, rBottom: 14, bulge: 16.5, face: true }),
    { kind: 'ball', d: ball(50, 40.5, 12.5) },
  ],
  [ROOK]: [
    ...base(29),
    ...turned({ top: 48, bottom: 77, rTop: 17.5, rBottom: 21, bulge: 18 }),
    ...turned({ top: 43, bottom: 48.5, rTop: 21.5, rBottom: 17.5, bulge: 20 }),
    ...turned({ top: 30, bottom: 43.5, rTop: 22, rBottom: 21.5, face: true }),
    { kind: 'hollow', d: disc(30, 15.5) },
    ...merlons(30, 18.75, 7, 'back'),
    ...merlons(30, 18.75, 7, 'front'),
  ],
  [KNIGHT]: [
    ...base(29),
    ...turned({ top: 71, bottom: 77, rTop: 21, rBottom: 22, bulge: 23, face: true }),
    { kind: 'body', d: HORSE },
    { kind: 'line', d: 'M 47 25 C 56 26.5 63 32.5 66.5 40.5 C 68.5 46.5 68.5 52.5 67 58.5' },
    { kind: 'line', d: 'M 15.8 50.6 C 18.6 51.6 21.6 52 24.2 51' },
    { kind: 'dot', d: ball(32.5, 33, 2.2) },
    { kind: 'dot', d: ball(19.4, 45.2, 1.3) },
  ],
  [BISHOP]: [
    ...base(27),
    ...turned({ top: 52, bottom: 77, rTop: 8.5, rBottom: 16, bulge: 9 }),
    ...turned({ top: 47.5, bottom: 52.5, rTop: 14, rBottom: 13, bulge: 15.5, face: true }),
    ...turned({ top: 44.5, bottom: 48, rTop: 10, rBottom: 10.5, face: true }),
    { kind: 'body', d: MITRE },
    { kind: 'line', d: 'M 57.5 25 L 46.5 35.5' },
    { kind: 'ball', d: ball(50, 13.5, 4.5) },
  ],
  [QUEEN]: [
    ...base(30),
    ...turned({ top: 44, bottom: 77, rTop: 9.5, rBottom: 18, bulge: 10 }),
    ...turned({ top: 39.5, bottom: 44.5, rTop: 16, rBottom: 15, bulge: 17.5, face: true }),
    ...turned({ top: 36.5, bottom: 40, rTop: 11.5, rBottom: 12, face: true }),
    ...turned({ top: 21, bottom: 37, rTop: 20, rBottom: 10.5, bulge: 11.5, face: true }),
    ...coronet(21, 18, 3, 'back'),
    { kind: 'body', d: dome(21, 13, 9.5) },
    ...coronet(21, 18, 3, 'front'),
    { kind: 'ball', d: ball(50, 9.5, 4.5) },
  ],
  [KING]: [
    ...base(30),
    ...turned({ top: 42, bottom: 77, rTop: 9.5, rBottom: 18, bulge: 10 }),
    ...turned({ top: 37.5, bottom: 42.5, rTop: 16, rBottom: 15, bulge: 17.5, face: true }),
    ...turned({ top: 34.5, bottom: 38, rTop: 11.5, rBottom: 12, face: true }),
    ...turned({ top: 22, bottom: 35, rTop: 17, rBottom: 10.5, bulge: 11.5, face: true }),
    { kind: 'body', d: dome(22, 14.5, 7) },
    { kind: 'body', d: CROSS },
  ],
};

export const PIECE_NAMES: Record<number, string> = {
  [PAWN]: 'pawn',
  [KNIGHT]: 'knight',
  [BISHOP]: 'bishop',
  [ROOK]: 'rook',
  [QUEEN]: 'queen',
  [KING]: 'king',
};

/**
 * The board in units where a square is 100: a wooden frame round the 8 × 8 squares (coordinates
 * sit on it) and the board's front edge below the frame, which gives it thickness.
 */
export const CHESS_BOARD = {
  cell: 100,
  frame: 34,
  edge: 18,
  width: 868,
  height: 886,
  radius: 18,
} as const;

/** The dark squares of the 800 by 800 area as one path (the top left square is light). */
export const CHESS_DARK_SQUARES = Array.from({ length: 64 }, (_, i) => i)
  .filter((i) => ((i >> 3) + (i & 7)) % 2 === 1)
  .map((i) => `M ${(i & 7) * 100} ${(i >> 3) * 100} h 100 v 100 h -100 Z`)
  .join(' ');

/**
 * Faint wood grain for the squares (800 by 800 area): across on the light squares, along on the
 * dark ones, as on an inlaid board. The same every time.
 */
export const CHESS_GRAIN = ((): { light: string; dark: string } => {
  const random = seededRandom(44);
  const light: string[] = [];
  const dark: string[] = [];
  for (let i = 0; i < 64; i++) {
    const x = (i & 7) * 100;
    const y = (i >> 3) * 100;
    const isLight = ((i >> 3) + (i & 7)) % 2 === 0;
    for (let line = 0; line < 4; line++) {
      const at = 14 + line * 24 + (random.next() - 0.5) * 12;
      const wave = (random.next() - 0.5) * 18;
      const drift = (random.next() - 0.5) * 8;
      if (isLight) {
        light.push(
          `M ${x + 2} ${n(y + at)} Q ${x + 50} ${n(y + at + wave)} ${x + 98} ${n(y + at + drift)}`,
        );
      } else {
        dark.push(
          `M ${n(x + at)} ${y + 2} Q ${n(x + at + wave)} ${y + 50} ${n(x + at + drift)} ${y + 98}`,
        );
      }
    }
  }
  return { light: light.join(' '), dark: dark.join(' ') };
})();
