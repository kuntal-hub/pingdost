// Lucide icons as small SVG pictures for expo-image (CHANGES 2026-12-13). react-native-svg makes
// one native view per shape and paints every icon into a new bitmap on the main thread the first
// time it shows (and again after each re-attach), which was a large part of opening a chat. The
// picture is drawn in black and tinted, so one decoded copy serves every colour.
import { encodeUtf8, toBase64 } from '@/utils/bytes';

/** A Lucide icon's shapes: `[tag, attributes]` pairs, as its module carries them. */
export type IconNode = readonly (readonly [string, Readonly<Record<string, string | number>>])[];

const INK = '#000000';

/**
 * The shapes of a lucide-react-native icon component, or undefined for anything else. Its
 * `createLucideIcon` makes a forwardRef whose render only passes the icon's data on, so calling
 * it outside React is safe.
 */
export function iconNodeOf(glyph: unknown): IconNode | undefined {
  const render = (glyph as { render?: unknown } | null | undefined)?.render;
  if (typeof render !== 'function') return undefined;
  try {
    const element = (render as (props: object, ref: null) => unknown)({}, null) as
      { props?: { icon?: { node?: unknown } } } | null | undefined;
    const node = element?.props?.icon?.node;
    return Array.isArray(node) && node.length > 0 ? (node as IconNode) : undefined;
  } catch {
    return undefined;
  }
}

function escape(value: string | number): string {
  return String(value)
    .replace(/&/g, '&amp;')
    .replace(/"/g, '&quot;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');
}

/**
 * A standalone SVG of the icon, attribute for attribute what lucide-react-native draws: Lucide's
 * defaults, then the icon's stroke, width and fill, then the shape's own attributes. The colour is
 * black (`currentColor` too); the image's tint gives the real one.
 */
export function iconSvg(node: IconNode, strokeWidth: number, filled: boolean): string {
  const shapes = node.map(([tag, own]) => {
    const attributes: Record<string, string | number> = {
      fill: filled ? INK : 'none',
      stroke: INK,
      'stroke-width': strokeWidth,
      'stroke-linecap': 'round',
      'stroke-linejoin': 'round',
    };
    for (const [name, value] of Object.entries(own)) {
      if (name === 'key') continue;
      attributes[name] = value === 'currentColor' ? INK : value;
    }
    const text = Object.entries(attributes)
      .map(([name, value]) => `${name}="${escape(value)}"`)
      .join(' ');
    return `<${tag} ${text}/>`;
  });
  return (
    '<svg xmlns="http://www.w3.org/2000/svg" width="24" height="24" viewBox="0 0 24 24">' +
    shapes.join('') +
    '</svg>'
  );
}

const sources = new WeakMap<object, Map<string, { uri: string }>>();

/**
 * The image source for an icon at a stroke width, filled or not, made once and then reused (a
 * stable object, so the image never reloads). Undefined when the component is not a Lucide icon.
 */
export function iconSource(
  glyph: unknown,
  strokeWidth: number,
  filled: boolean,
): { uri: string } | undefined {
  if (glyph === null || (typeof glyph !== 'object' && typeof glyph !== 'function'))
    return undefined;
  let byStyle = sources.get(glyph);
  const key = `${strokeWidth}|${filled ? 1 : 0}`;
  const known = byStyle?.get(key);
  if (known) return known;
  const node = iconNodeOf(glyph);
  if (!node) return undefined;
  const source = {
    uri: `data:image/svg+xml;base64,${toBase64(encodeUtf8(iconSvg(node, strokeWidth, filled)))}`,
  };
  if (!byStyle) {
    byStyle = new Map();
    sources.set(glyph, byStyle);
  }
  byStyle.set(key, source);
  return source;
}
