import { describe, expect, it } from 'vitest';

import { cardTilt, fanLayout, tableArt, tableSpots, towardCentre } from './table';

describe('card tables', () => {
  it('puts the user at the bottom and the others clockwise from the left', () => {
    for (let seats = 2; seats <= 6; seats++) {
      for (let you = 0; you < seats; you++) {
        const spots = tableSpots(seats, you);
        expect(spots.map((s) => s.seat)).toEqual(Array.from({ length: seats }, (_, i) => i));
        expect(spots[you]).toMatchObject({ rel: 0, side: 'bottom' });
        // In play order the others go left → top → right (x never goes back).
        const others = [...spots].filter((s) => s.rel > 0).sort((a, b) => a.rel - b.rel);
        for (let i = 1; i < others.length; i++) {
          expect(others[i]!.x).toBeGreaterThan(others[i - 1]!.x);
        }
        for (const s of spots) {
          expect(s.x).toBeGreaterThanOrEqual(0);
          expect(s.x).toBeLessThanOrEqual(1);
          expect(s.y).toBeGreaterThanOrEqual(0);
          expect(s.y).toBeLessThanOrEqual(1);
          if (s.rel > 0) expect(s.y).toBeLessThan(0.7);
        }
      }
    }
  });

  it('seats two across from each other and four at the sides', () => {
    expect(tableSpots(2, 1).map((s) => s.side)).toEqual(['top', 'bottom']);
    expect(tableSpots(4, 0).map((s) => s.side)).toEqual(['bottom', 'left', 'top', 'right']);
    expect(tableSpots(3, 0).map((s) => s.side)).toEqual(['bottom', 'left', 'right']);
    // Watching: seat 0 is at the bottom.
    expect(tableSpots(3, -1)[0]!.side).toBe('bottom');
  });

  it('lands played cards between the seat and the centre', () => {
    const top = tableSpots(4, 0)[2]!;
    const landed = towardCentre(top, 0.4);
    expect(landed.y).toBeGreaterThan(top.y);
    expect(landed.y).toBeLessThan(0.44);
  });

  it('fans a hand inside its width, the middle card highest', () => {
    for (const count of [1, 2, 7, 13, 20]) {
      const fan = fanLayout(count, 500, 60);
      expect(fan).toHaveLength(count);
      expect(fan[0]!.left).toBeGreaterThanOrEqual(0);
      expect(fan[count - 1]!.left + 60).toBeLessThanOrEqual(500.001);
      const mid = Math.floor((count - 1) / 2);
      expect(Math.min(...fan.map((c) => c.top))).toBeCloseTo(fan[mid]!.top);
      expect(fan[0]!.rotate).toBeLessThanOrEqual(0);
    }
  });

  it('draws the table inside its box', () => {
    const art = tableArt(800, 360);
    for (const d of [art.edge, art.rail, art.felt, art.line]) {
      expect(d.startsWith('M')).toBe(true);
      expect(d.endsWith('Z')).toBe(true);
      const numbers = d.match(/-?\d+(\.\d+)?/g)!.map(Number);
      expect(Math.min(...numbers)).toBeGreaterThanOrEqual(0);
      expect(Math.max(...numbers)).toBeLessThanOrEqual(800);
    }
    expect(cardTilt(5)).toBe(cardTilt(5));
    expect(Math.abs(cardTilt(12, 3))).toBeLessThanOrEqual(8);
  });
});
