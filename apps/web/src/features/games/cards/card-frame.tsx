// The card games' page in the browser (CHANGES 2026-11-22): Last Card, Call Bridge and Poker fill
// a wide table instead of the narrow column the other games use. A browser can't turn the phone
// for us, so a button puts the page in full screen and asks for landscape where the browser
// allows it (phone browsers in full screen); narrow portrait screens get a hint to turn sideways.
import { Maximize, Minimize, Smartphone } from 'lucide-react';
import { useEffect, useState, type RefObject } from 'react';

import { IconButton } from '@/components/ui/button';
import type { TurnGameId } from '@pingdost/games';

export function isCardTable(id: TurnGameId): boolean {
  return id === 'last-card' || id === 'call-bridge' || id === 'poker' || id === 'twenty-nine';
}

type Lockable = ScreenOrientation & { lock?: (orientation: string) => Promise<void> };

/** Full screen on `target`, turning to landscape where the browser lets a page ask. */
export function FullscreenButton({ target }: { target: RefObject<HTMLElement | null> }) {
  const [on, setOn] = useState(
    () => typeof document !== 'undefined' && !!document.fullscreenElement,
  );
  useEffect(() => {
    const changed = () => setOn(!!document.fullscreenElement);
    document.addEventListener('fullscreenchange', changed);
    return () => document.removeEventListener('fullscreenchange', changed);
  }, []);
  if (typeof document === 'undefined' || !document.fullscreenEnabled) return null;
  const toggle = async () => {
    try {
      if (document.fullscreenElement) {
        await document.exitFullscreen();
        return;
      }
      await target.current?.requestFullscreen();
      // Only phone browsers in full screen allow this; elsewhere it rejects, which is fine.
      await (screen.orientation as Lockable).lock?.('landscape');
    } catch {
      // Full screen or the lock was refused: the table still fits the window.
    }
  };
  return (
    <IconButton
      aria-label={on ? 'Leave full screen' : 'Full screen, landscape'}
      onClick={() => void toggle()}
    >
      {on ? <Minimize aria-hidden size={20} /> : <Maximize aria-hidden size={20} />}
    </IconButton>
  );
}

/** A narrow screen held upright: suggest turning it sideways. */
export function RotateHint() {
  const [portrait, setPortrait] = useState(false);
  useEffect(() => {
    const query = window.matchMedia('(orientation: portrait) and (max-width: 720px)');
    const update = () => setPortrait(query.matches);
    update();
    query.addEventListener('change', update);
    return () => query.removeEventListener('change', update);
  }, []);
  if (!portrait) return null;
  return (
    <p className="flex items-center justify-center gap-2 text-center text-sm text-muted">
      <Smartphone aria-hidden size={16} className="rotate-90" />
      Turn your phone sideways (or use full screen) for a bigger table.
    </p>
  );
}
