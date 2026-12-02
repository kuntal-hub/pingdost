// Card tables (Last Card, Call Bridge, Poker; CHANGES 2026-11-22): where each player sits round
// a table seen from the user's chair, the table's outline in perspective, and the fan of cards in
// the user's hand. Both apps draw from these numbers, so the tables look the same. Positions are
// fractions of the table's box (x across, y down).

export type TableSide = 'bottom' | 'left' | 'top' | 'right';

export interface TablePoint {
  x: number;
  y: number;
}

export interface TableSpot extends TablePoint {
  seat: number;
  /** Place in play order from the user (0: the user, at the bottom). */
  rel: number;
  /** The table edge the seat is on: card fans lie along it. */
  side: TableSide;
}

/** The middle of the cloth, a little above the box's middle (the user's hand takes the bottom). */
export const TABLE_CENTRE: TablePoint = { x: 0.5, y: 0.44 };

const RX = 0.43;
const RY = 0.35;
const CY = 0.46;

/**
 * Angles (degrees, y down: 180 left, 270 top, 360 right) of the other players, in play order.
 * Play goes clockwise as seen from above: from the user to the left, over the top, to the right.
 */
const ARCS: Record<number, number[]> = {
  1: [270],
  2: [200, 340],
  3: [180, 270, 360],
  4: [180, 240, 300, 360],
  5: [180, 225, 270, 315, 360],
};

function sideOf(angle: number): TableSide {
  if (angle < 225) return 'left';
  if (angle > 315) return 'right';
  return 'top';
}

/**
 * Every seat's place: the user (or seat 0 for someone watching) at the bottom, the others
 * following in play order (seat + 1 is next) clockwise from the left.
 */
export function tableSpots(seats: number, you: number): TableSpot[] {
  const me = you >= 0 && you < seats ? you : 0;
  const arc = ARCS[seats - 1] ?? [];
  return Array.from({ length: seats }, (_, seat) => {
    const rel = (seat - me + seats) % seats;
    if (rel === 0) return { seat, rel, x: 0.5, y: 0.9, side: 'bottom' };
    const angle = arc[rel - 1] ?? 270;
    const rad = (angle * Math.PI) / 180;
    return {
      seat,
      rel,
      x: 0.5 + RX * Math.cos(rad),
      y: CY + RY * Math.sin(rad),
      side: sideOf(angle),
    };
  });
}

/** A point `t` of the way from the table's centre to `p` (where a seat's played card lands). */
export function towardCentre(p: TablePoint, t: number): TablePoint {
  return {
    x: TABLE_CENTRE.x + (p.x - TABLE_CENTRE.x) * t,
    y: TABLE_CENTRE.y + (p.y - TABLE_CENTRE.y) * t,
  };
}

/** A small tilt for a card lying on the table, the same for the same card every time. */
export function cardTilt(card: number, seat = 0): number {
  return (((card + 7) * 37 + seat * 11) % 17) - 8;
}

// The table: a rounded trapezoid (the far edge is narrower: perspective), a wooden rail with
// its front edge showing (thickness), the cloth inside, and a fine line round the cloth.

type Point = readonly [number, number];

function roundedPolygon(points: readonly Point[], radius: number): string {
  const n = points.length;
  const f = (v: number) => Math.round(v * 10) / 10;
  let d = '';
  for (let i = 0; i < n; i++) {
    const prev = points[(i - 1 + n) % n]!;
    const cur = points[i]!;
    const next = points[(i + 1) % n]!;
    const toward = (to: Point) => {
      const dx = to[0] - cur[0];
      const dy = to[1] - cur[1];
      const length = Math.hypot(dx, dy);
      const r = Math.min(radius, length / 2);
      return [cur[0] + (dx / length) * r, cur[1] + (dy / length) * r] as const;
    };
    const a = toward(prev);
    const b = toward(next);
    d += `${i === 0 ? 'M' : 'L'}${f(a[0])} ${f(a[1])}Q${f(cur[0])} ${f(cur[1])} ${f(b[0])} ${f(b[1])}`;
  }
  return `${d}Z`;
}

function trapezoid(w: number, h: number, inset: number, top: number, bottom: number): Point[] {
  // The far edge is 84 % of the near one; insets keep the sides parallel to the outline.
  const slant = 0.07 * w;
  return [
    [inset * 1.1, h - bottom - inset],
    [slant + inset * 1.25, top + inset],
    [w - slant - inset * 1.25, top + inset],
    [w - inset * 1.1, h - bottom - inset],
  ];
}

export interface TableArt {
  /** The soft shadow under the table: an ellipse. */
  shadow: { cx: number; cy: number; rx: number; ry: number };
  /** The rail's front edge (draw first, darker), the rail, the cloth, the line on the cloth. */
  edge: string;
  rail: string;
  felt: string;
  line: string;
}

/** The table drawn into a `width` × `height` box (an SVG path for each layer). */
export function tableArt(width: number, height: number): TableArt {
  const unit = Math.min(width, height);
  const top = height * 0.03;
  const bottom = height * 0.05;
  const thick = Math.max(4, unit * 0.025);
  const rail = Math.max(6, unit * 0.05);
  const radius = unit * 0.2;
  const outline = trapezoid(width, height, 0, top, bottom);
  const edge = outline.map(([x, y]) => [x, y + thick] as const);
  return {
    shadow: { cx: width / 2, cy: height - bottom + thick, rx: width * 0.5, ry: unit * 0.06 },
    edge: roundedPolygon(edge, radius),
    rail: roundedPolygon(outline, radius),
    felt: roundedPolygon(trapezoid(width, height, rail, top, bottom), radius - rail * 0.6),
    line: roundedPolygon(
      trapezoid(width, height, rail + unit * 0.035, top, bottom),
      radius - rail * 0.6 - unit * 0.03,
    ),
  };
}

export interface FanCard {
  /** Left edge and top of the card in the fan's box, and its turn in degrees. */
  left: number;
  top: number;
  rotate: number;
}

/**
 * The user's hand as a fan: cards overlap to fit `width`, turn a little from the middle out and
 * drop along an arc. `top` is 0 for the middle card.
 */
export function fanLayout(count: number, width: number, cardWidth: number): FanCard[] {
  if (count <= 0) return [];
  const step =
    count === 1 ? 0 : Math.min(cardWidth * 0.72, (width - cardWidth) / Math.max(1, count - 1));
  const total = cardWidth + step * (count - 1);
  const start = (width - total) / 2;
  const mid = (count - 1) / 2;
  const turn = Math.min(4, 36 / Math.max(count, 1));
  return Array.from({ length: count }, (_, i) => {
    const off = i - mid;
    return {
      left: start + i * step,
      top: off * off * cardWidth * 0.008 * (12 / Math.max(count, 6)),
      rotate: off * turn,
    };
  });
}
