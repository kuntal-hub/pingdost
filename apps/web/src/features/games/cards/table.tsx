// The card table in the browser (CHANGES 2026-11-22): a cloth table in perspective with a wooden
// rail (its front edge shows, and it casts a shadow), a name plate for every player round it, and
// the box the table fills (measured, so cards land at pixel positions). The shapes come from
// `tableArt` / `tableSpots` in @pingdost/games: the phone draws the same table.
import { memo, useId, useLayoutEffect, useRef, useState, type ReactNode } from 'react';

import { tableArt, type SeatColor, type TablePoint } from '@pingdost/games';
import { gameBoardColors } from '@pingdost/ui-tokens';

import { Glow } from './motion';
import { ShapeGlyph } from '../shape';

/** The table's box: width and height in pixels (0 until measured). */
export function useBoxSize<T extends HTMLElement>() {
  const ref = useRef<T | null>(null);
  const [size, setSize] = useState({ width: 0, height: 0 });
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    const measure = () => {
      const box = el.getBoundingClientRect();
      setSize((s) =>
        Math.abs(s.width - box.width) < 1 && Math.abs(s.height - box.height) < 1
          ? s
          : { width: Math.floor(box.width), height: Math.floor(box.height) },
      );
    };
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(el);
    return () => observer.disconnect();
  }, []);
  return [ref, size] as const;
}

export const FeltTable = memo(function FeltTable({
  width,
  height,
  dark,
}: {
  width: number;
  height: number;
  dark: boolean;
}) {
  const { felt } = gameBoardColors(dark);
  const id = useId().replace(/:/g, '');
  const art = tableArt(width, height);
  return (
    <svg
      aria-hidden
      className="pointer-events-none absolute left-0 top-0"
      width={width}
      height={height}
    >
      <defs>
        <linearGradient id={`${id}rail`} x1="0" y1="0" x2="0" y2="1">
          <stop offset="0" stopColor={felt.railLight} />
          <stop offset="0.55" stopColor={felt.rail} />
          <stop offset="1" stopColor={felt.railDark} />
        </linearGradient>
        <radialGradient id={`${id}cloth`} cx="50%" cy="42%" r="70%">
          <stop offset="0" stopColor={felt.clothLight} />
          <stop offset="0.6" stopColor={felt.cloth} />
          <stop offset="1" stopColor={felt.clothDark} />
        </radialGradient>
        <filter id={`${id}blur`} x="-10%" y="-50%" width="120%" height="200%">
          <feGaussianBlur stdDeviation="6" />
        </filter>
      </defs>
      <ellipse {...art.shadow} fill={felt.shadow} filter={`url(#${id}blur)`} />
      <path d={art.edge} fill={felt.railDark} />
      <path d={art.rail} fill={`url(#${id}rail)`} />
      <path d={art.felt} fill={`url(#${id}cloth)`} />
      <path d={art.line} fill="none" stroke={felt.line} strokeWidth={1.5} />
    </svg>
  );
});

export function at(p: TablePoint, width: number, height: number) {
  return { x: p.x * width, y: p.y * height };
}

export function clampBox(
  x: number,
  y: number,
  w: number,
  h: number,
  width: number,
  height: number,
) {
  return {
    left: Math.min(Math.max(4, x - w / 2), width - w - 4),
    top: Math.min(Math.max(4, y - h / 2), height - h - 4),
  };
}

export function SeatPlate({
  name,
  detail,
  color,
  active,
  gone = false,
  timeLeft = null,
  dark,
  width,
  badge,
}: {
  name: string;
  detail: string | null;
  color: SeatColor;
  active: boolean;
  gone?: boolean;
  timeLeft?: number | null;
  dark: boolean;
  width: number;
  badge?: ReactNode;
}) {
  const { felt, players } = gameBoardColors(dark);
  const look = players[color];
  return (
    <div
      role="group"
      aria-label={`${name}${detail ? `, ${detail}` : ''}${active ? ', playing now' : ''}`}
      className="relative flex items-center gap-1.5 rounded-[14px] px-1.5 py-1"
      style={{
        width,
        backgroundColor: felt.seat,
        border: `1.5px solid ${active ? felt.glow : 'transparent'}`,
        opacity: gone ? 0.5 : 1,
        boxShadow: `0 2px 6px ${felt.shadow}`,
        color: felt.ink,
      }}
    >
      {active && <Glow color={felt.glow} radius={14} />}
      <span
        aria-hidden
        className="flex size-6 shrink-0 items-center justify-center rounded-full border-2"
        style={{ backgroundColor: look.fill, borderColor: look.ring }}
      >
        <svg width={12} height={12} viewBox="-6 -6 12 12">
          <ShapeGlyph color={color} size={12} fill={look.on} />
        </svg>
      </span>
      <span className="min-w-0 flex-1">
        <span className="block truncate text-xs font-bold">{name}</span>
        {detail !== null && <span className="block truncate text-[11px] opacity-85">{detail}</span>}
        {active && timeLeft !== null && (
          <span
            className="mt-0.5 block h-[3px] overflow-hidden rounded-full"
            style={{ backgroundColor: felt.line }}
          >
            <span
              className="block h-full"
              style={{ width: `${Math.round(timeLeft * 100)}%`, backgroundColor: felt.glow }}
            />
          </span>
        )}
      </span>
      {badge}
    </div>
  );
}

export function DealerChip({ dark, size = 18 }: { dark: boolean; size?: number }) {
  const { felt } = gameBoardColors(dark);
  return (
    <span
      aria-label="Dealer"
      className="flex shrink-0 items-center justify-center rounded-full font-extrabold"
      style={{
        width: size,
        height: size,
        backgroundColor: felt.chip,
        color: felt.seat,
        fontSize: size * 0.58,
        boxShadow: `0 1px 2px ${felt.shadow}`,
      }}
    >
      D
    </span>
  );
}
