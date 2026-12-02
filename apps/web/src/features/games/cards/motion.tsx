// Card motion in the browser (CHANGES 2026-11-22): a card flies from where it came from to where
// it lands, a finished trick slides to its winner, a card turns over, the player whose turn it is
// glows, a short note pops up, and a winner gets confetti. Each is a `pd-*` class in styles.css
// with its distances in CSS variables, so the Calm and Off settings apply (styles.css).
import { useMemo, type CSSProperties, type ReactNode } from 'react';

import { cn } from '@/lib/cn';

type Vars = CSSProperties & Record<`--pd-${string}`, string>;

export interface FlyFrom {
  x: number;
  y: number;
  rotate?: number;
  scale?: number;
}

/** Lands its children: they start at `from` (px, relative) and arrive where they are placed. */
export function Fly({
  from,
  run,
  duration,
  delay = 0,
  className,
  style,
  children,
}: {
  from: FlyFrom;
  run: boolean;
  duration: number;
  delay?: number;
  className?: string;
  style?: CSSProperties;
  children: ReactNode;
}) {
  const vars: Vars | undefined = run
    ? {
        '--pd-dx': `${from.x}px`,
        '--pd-dy': `${from.y}px`,
        '--pd-rot': `${from.rotate ?? 0}deg`,
        '--pd-scale': String(from.scale ?? 0.75),
        '--pd-ms': `${duration}ms`,
        '--pd-delay': `${delay}ms`,
      }
    : undefined;
  return (
    <span
      className={cn('block', run && duration > 0 && 'pd-card-fly', className)}
      style={{ ...style, ...vars }}
    >
      {children}
    </span>
  );
}

/** Holds its children for `delay`, then slides them `to` (px) and fades them out. */
export function Sweep({
  to,
  run,
  duration,
  delay,
  className,
  style,
  children,
}: {
  to: { x: number; y: number };
  run: boolean;
  duration: number;
  delay: number;
  className?: string;
  style?: CSSProperties;
  children: ReactNode;
}) {
  const vars: Vars | undefined = run
    ? {
        '--pd-dx': `${to.x}px`,
        '--pd-dy': `${to.y}px`,
        '--pd-ms': `${duration}ms`,
        '--pd-delay': `${delay}ms`,
      }
    : undefined;
  return (
    <span
      className={cn('block', run && duration > 0 && 'pd-card-sweep', className)}
      style={{ ...style, ...vars }}
    >
      {children}
    </span>
  );
}

/** Turns a card over: `back` turns away, then the face (children) turns in. */
export function TurnOver({
  run,
  duration,
  delay = 0,
  back,
  children,
}: {
  run: boolean;
  duration: number;
  delay?: number;
  back: ReactNode;
  children: ReactNode;
}) {
  if (!run || duration <= 0) return <>{children}</>;
  const vars: Vars = { '--pd-ms': `${duration}ms`, '--pd-delay': `${delay}ms` };
  return (
    <span className="pd-card-turn relative block" style={vars}>
      <span className="pd-turn-face block">{children}</span>
      <span className="pd-turn-back absolute inset-0 block">{back}</span>
    </span>
  );
}

/** A soft ring that breathes round whoever plays now. */
export function Glow({ color, radius }: { color: string; radius: number }) {
  return (
    <span
      aria-hidden
      className="pd-seat-glow pointer-events-none absolute -inset-[5px] block"
      style={{
        borderRadius: radius + 5,
        border: `3px solid ${color}`,
        boxShadow: `0 0 12px 2px ${color}`,
      }}
    />
  );
}

/** Something that shows for a moment and goes: a "+1" rising (`rise`), or a note. */
export function Flash({
  duration,
  delay = 0,
  rise = false,
  className,
  style,
  children,
}: {
  duration: number;
  delay?: number;
  rise?: boolean;
  className?: string;
  style?: CSSProperties;
  children: ReactNode;
}) {
  const vars: Vars = { '--pd-ms': `${duration}ms`, '--pd-delay': `${delay}ms` };
  return (
    <span
      className={cn('pointer-events-none block', rise ? 'pd-float-up' : 'pd-flash-note', className)}
      style={{ ...style, ...vars }}
    >
      {children}
    </span>
  );
}

const jitter = (i: number, salt: number) => {
  const v = Math.sin(i * 12.9898 + salt * 78.233) * 43758.5453;
  return v - Math.floor(v);
};

/** Confetti over the table for a winner (hidden when Motion is Calm or Off). */
export function Confetti({
  height,
  colors,
  run,
}: {
  height: number;
  colors: readonly string[];
  run: boolean;
}) {
  const pieces = useMemo(
    () =>
      Array.from({ length: 48 }, (_, i) => ({
        left: `${jitter(i, 1) * 100}%`,
        size: 6 + jitter(i, 2) * 6,
        color: colors[i % colors.length]!,
        round: i % 3 === 0,
        vars: {
          '--pd-dx': `${(jitter(i, 3) - 0.5) * 220}px`,
          '--pd-fall': `${height + 20}px`,
          '--pd-rot': `${360 + jitter(i, 4) * 540}deg`,
          '--pd-ms': `${1700 + jitter(i, 6) * 1100}ms`,
          '--pd-delay': `${jitter(i, 5) * 700}ms`,
        },
      })),
    [height, colors],
  );
  if (!run) return null;
  return (
    <span
      aria-hidden
      className="pd-confetti pointer-events-none absolute inset-0 z-30 block overflow-hidden"
    >
      {pieces.map((p, i) => (
        <span
          key={i}
          className="pd-confetti-piece absolute top-0 block"
          style={{
            ...p.vars,
            left: p.left,
            width: p.size,
            height: p.round ? p.size : p.size * 0.45,
            borderRadius: p.round ? p.size / 2 : 1,
            backgroundColor: p.color,
          }}
        />
      ))}
    </span>
  );
}
