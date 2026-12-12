import { describe, expect, it } from 'vitest';

import { decodeUtf8, fromBase64 } from '@/utils/bytes';

import { iconNodeOf, iconSource, iconSvg, type IconNode } from './icon-svg';

/** What lucide-react-native's `createLucideIcon` makes: a forwardRef whose render passes the data. */
function lucideLike(node: IconNode) {
  return {
    $$typeof: Symbol.for('react.forward_ref'),
    render: (props: object) => ({
      type: 'Icon',
      props: { icon: { name: 'x', size: 24, node }, ...props },
    }),
  };
}

const CIRCLE: IconNode = [
  ['circle', { cx: '12', cy: '12', r: '10', key: 'a1' }],
  ['path', { d: 'M8 12h8', key: 'b2' }],
];

function svgOf(uri: string): string {
  return decodeUtf8(fromBase64(uri.replace('data:image/svg+xml;base64,', '')));
}

describe('iconNodeOf', () => {
  it('reads the shapes of a Lucide icon component', () => {
    expect(iconNodeOf(lucideLike(CIRCLE))).toBe(CIRCLE);
  });

  it('gives nothing for components that are not Lucide icons', () => {
    expect(iconNodeOf(() => null)).toBeUndefined();
    expect(iconNodeOf(null)).toBeUndefined();
    expect(iconNodeOf(lucideLike([]))).toBeUndefined();
    expect(
      iconNodeOf({
        render: () => {
          throw new Error('needs React');
        },
      }),
    ).toBeUndefined();
  });
});

describe('iconSvg', () => {
  it('draws each shape the way Lucide does: black stroke, round ends, no fill', () => {
    const svg = iconSvg(CIRCLE, 2.2, false);
    expect(svg).toMatch(
      /^<svg xmlns="http:\/\/www\.w3\.org\/2000\/svg" width="24" height="24" viewBox="0 0 24 24">/,
    );
    expect(svg).toContain(
      '<circle fill="none" stroke="#000000" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" cx="12" cy="12" r="10"/>',
    );
    expect(svg).toContain('<path fill="none" stroke="#000000" stroke-width="2.2"');
    expect(svg).toContain('d="M8 12h8"/>');
    expect(svg).not.toContain('key=');
    expect(svg.endsWith('</svg>')).toBe(true);
  });

  it('fills every shape when filled, and keeps a shape’s own attributes over the icon’s', () => {
    const node: IconNode = [
      ['path', { d: 'M1 1', key: 'k' }],
      ['circle', { cx: '5', cy: '5', r: '1', fill: 'currentColor', stroke: 'none', key: 'k2' }],
    ];
    const filled = iconSvg(node, 2, true);
    expect(filled).toContain('<path fill="#000000" stroke="#000000" stroke-width="2"');
    const own = iconSvg(node, 2, false);
    expect(own).toContain('<circle fill="#000000" stroke="none"');
    expect(own).not.toContain('currentColor');
  });

  it('escapes attribute values', () => {
    expect(iconSvg([['path', { d: 'a"<&' }]], 2, false)).toContain('d="a&quot;&lt;&amp;"');
  });
});

describe('iconSource', () => {
  it('builds one data URI per icon, stroke width and fill, and reuses it', () => {
    const glyph = lucideLike(CIRCLE);
    const first = iconSource(glyph, 2.2, false);
    expect(first).toBeDefined();
    expect(iconSource(glyph, 2.2, false)).toBe(first);
    expect(iconSource(glyph, 2.6, false)).not.toBe(first);
    expect(iconSource(glyph, 2.2, true)).not.toBe(first);
    expect(svgOf(first!.uri)).toBe(iconSvg(CIRCLE, 2.2, false));
  });

  it('gives nothing when the component is not a Lucide icon', () => {
    expect(iconSource(() => null, 2, false)).toBeUndefined();
  });
});
