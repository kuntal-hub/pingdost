// The user's hand in the browser (CHANGES 2026-11-22): the cards fanned along the bottom of the
// table, turning a little from the middle out. Cards that can be played stand up (and lift more
// under the pointer); when one leaves, the rest close up; dealt cards fly in from the dealer.
// Three layers per card: its place in the fan (a transition), its arrival (a one-off flight), and
// its turn and lift (a transition).
import type { ReactNode } from 'react';

import { cn } from '@/lib/cn';
import { fanLayout } from '@pingdost/games';

import { Fly, type FlyFrom } from './motion';

/** Where a played card left the hand (its centre in the table, and its turn). */
export interface HandOrigin {
  x: number;
  y: number;
  rotate: number;
}

export interface HandItem {
  id: string | number;
  label: string;
  ok: boolean;
  disabled: boolean;
  /** Play it; `from` is where it left the hand. */
  onPress: (from: HandOrigin) => void;
  face: ReactNode;
  enter?: { from: FlyFrom; delay: number } | null;
}

export function HandFan({
  items,
  left,
  top,
  width,
  cardWidth,
  animate,
  duration,
}: {
  items: readonly HandItem[];
  left: number;
  top: number;
  width: number;
  cardWidth: number;
  animate: boolean;
  duration: number;
}) {
  const fan = fanLayout(items.length, width, cardWidth);
  const lift = cardWidth * 0.24;
  return (
    <div
      role="group"
      aria-label="Your cards"
      className="pointer-events-none absolute"
      style={{ left, top, width, height: cardWidth * 1.6 }}
    >
      {items.map((item, i) => {
        const spot = fan[i]!;
        return (
          <span
            key={item.id}
            className="pd-hand-slot absolute left-0 top-0 block"
            style={{ transform: `translate(${spot.left}px, ${spot.top}px)` }}
          >
            <Fly
              from={item.enter?.from ?? { x: 0, y: 0 }}
              run={animate && !!item.enter}
              duration={duration}
              delay={item.enter?.delay ?? 0}
            >
              <span
                className="pd-hand-lift block"
                style={{
                  transform: `rotate(${spot.rotate}deg) translateY(${item.ok ? -lift : 0}px)`,
                }}
              >
                <button
                  type="button"
                  aria-label={item.label}
                  disabled={item.disabled}
                  onClick={() =>
                    item.onPress({
                      x: left + spot.left + cardWidth / 2,
                      y: top + spot.top - (item.ok ? lift : 0) + (cardWidth * 1.42) / 2 - 8,
                      rotate: spot.rotate,
                    })
                  }
                  className={cn(
                    'pd-hand-card pointer-events-auto block cursor-pointer rounded-lg disabled:cursor-default',
                  )}
                >
                  {item.face}
                </button>
              </span>
            </Fly>
          </span>
        );
      })}
    </div>
  );
}
