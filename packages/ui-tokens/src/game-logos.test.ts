import { describe, expect, it } from 'vitest';

import { GAME_LOGO_SHADOW, GAME_LOGOS, gameLogoSvg, type GameLogoKey } from './game-logos';

const KEYS = Object.keys(GAME_LOGOS) as GameLogoKey[];
const count = (text: string, pattern: RegExp) => (text.match(pattern) ?? []).length;

describe('gameLogoSvg', () => {
  it('builds one standalone document per logo on the 48 grid, with its tile colors', () => {
    for (const key of KEYS) {
      const svg = gameLogoSvg(key);
      expect(svg.startsWith('<svg xmlns="http://www.w3.org/2000/svg"')).toBe(true);
      expect(svg).toContain('viewBox="0 0 48 48"');
      expect(svg).toContain(`stop-color="${GAME_LOGOS[key].tile[0]}"`);
      expect(svg).toContain(`stop-color="${GAME_LOGOS[key].tile[1]}"`);
      expect(svg).toContain('<g clip-path="url(#clip)">');
      expect(count(svg, /<g\b/g)).toBe(count(svg, /<\/g>/g));
      expect(svg.endsWith('</g></svg>')).toBe(true);
    }
  });

  it('draws every shape, plus a lowered copy under each shape marked shadow', () => {
    const art = GAME_LOGOS.dice;
    const svg = gameLogoSvg('dice');
    const shadows = art.shapes.filter((shape) => shape.shadow).length;
    expect(shadows).toBe(4);
    // Shapes and shadows, plus the tile rect, the clip rect and the sheen path.
    expect(count(svg, /<(rect|circle|path)\b/g)).toBe(art.shapes.length + shadows + 3);
    expect(count(svg, /transform="translate\(0 1\.5\)"/g)).toBe(shadows);
  });

  it('moves a shadowed circle down by 1.5 instead of transforming it', () => {
    const key = KEYS.find((k) => GAME_LOGOS[k].shapes.some((s) => s.kind === 'circle' && s.shadow));
    expect(key).toBeDefined();
    const circle = GAME_LOGOS[key!].shapes.find((s) => s.kind === 'circle' && s.shadow);
    if (circle?.kind !== 'circle') throw new Error('no shadowed circle');
    const svg = gameLogoSvg(key!);
    expect(svg).toContain(`cx="${circle.cx}" cy="${circle.cy + 1.5}" r="${circle.r}"`);
    expect(svg).toContain(`cx="${circle.cx}" cy="${circle.cy}" r="${circle.r}"`);
  });

  it('writes rgba colors as a color and an opacity, which every SVG renderer reads', () => {
    expect(GAME_LOGO_SHADOW).toMatch(/^rgba\(/);
    for (const key of KEYS) expect(gameLogoSvg(key)).not.toContain('rgba(');
    const svg = gameLogoSvg('dice');
    expect(svg).toContain('fill="#0F172A" fill-opacity="0.28"');
    // The sheen: white at 16 %.
    expect(svg).toContain('fill="#FFFFFF" fill-opacity="0.16"/></g></svg>');
  });

  it('keeps stroke-only paths unfilled and their strokes round', () => {
    const escape = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    let checked = 0;
    for (const key of KEYS) {
      const svg = gameLogoSvg(key);
      for (const shape of GAME_LOGOS[key].shapes) {
        if (shape.kind !== 'path' || !shape.stroke || shape.fill) continue;
        const element = new RegExp(`<path d="${escape(shape.d)}"[^>]*/>`).exec(svg)?.[0] ?? '';
        expect(element).toContain('fill="none" stroke="#');
        expect(element).toContain('stroke-linecap="round" stroke-linejoin="round"');
        checked++;
      }
    }
    expect(checked).toBeGreaterThan(0);
  });
});
