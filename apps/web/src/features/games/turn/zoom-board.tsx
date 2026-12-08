// A square window that zooms and moves a board (Dots and Boxes above 6 by 6; CHANGES 2026-12-08).
// The board keeps its own layout and clicks; the window scales it with a CSS transform written
// straight to the element (no React render per pointer move). Ctrl + wheel or a trackpad pinch
// zooms around the pointer, the wheel or a drag moves a zoomed board, two fingers pinch on a touch
// screen, and the buttons (or + / − / 0 with the board focused) zoom in, out and back. A drag never
// counts as a click on the board. Positions are fractions of the window's width, so a resize
// keeps the same part of the board in view.
import { Shrink, ZoomIn, ZoomOut } from 'lucide-react';
import {
  useCallback,
  useEffect,
  useRef,
  type KeyboardEvent,
  type PointerEvent as ReactPointerEvent,
  type ReactNode,
} from 'react';

import { IconButton } from '@/components/ui/button';

/** How much one press of Zoom in (or out) scales the board. */
const STEP = 1.6;
/** A press that moves this far (px) is a drag, not a click. */
const DRAG = 6;

interface View {
  /** 1 shows the whole board. */
  scale: number;
  /** The board's top-left corner in the window, as fractions of its width (≤ 0). */
  x: number;
  y: number;
}

interface Point {
  x: number;
  y: number;
}

/** Keeps the board covering the window: no empty edge shows past it. */
function clamp(view: View, maxScale: number): View {
  const scale = Math.min(maxScale, Math.max(1, view.scale));
  const edge = 1 - scale;
  return {
    scale,
    x: Math.min(0, Math.max(edge, view.x)),
    y: Math.min(0, Math.max(edge, view.y)),
  };
}

/** `view` zoomed to `scale`, keeping the board point under (u, v) (window fractions) in place. */
function zoomAround(view: View, scale: number, u: number, v: number, maxScale: number): View {
  const next = Math.min(maxScale, Math.max(1, scale));
  const bu = (u - view.x) / view.scale;
  const bv = (v - view.y) / view.scale;
  return clamp({ scale: next, x: u - bu * next, y: v - bv * next }, maxScale);
}

export function ZoomBoard({
  maxScale,
  resetKey,
  label,
  children,
}: {
  /** The closest zoom. */
  maxScale: number;
  /** A new value shows the whole board again (a new game, another board size). */
  resetKey: string | number;
  /** The window's name for screen readers. */
  label: string;
  children: ReactNode;
}) {
  const frame = useRef<HTMLDivElement | null>(null);
  const layer = useRef<HTMLDivElement | null>(null);
  const view = useRef<View>({ scale: 1, x: 0, y: 0 });
  const pointers = useRef(new Map<number, Point>());
  /** The gesture in progress, from its start (or the last change in fingers). */
  const start = useRef<{ view: View; at: Point; spread: number } | null>(null);
  const moved = useRef(false);

  const show = useCallback((next: View, glide = false) => {
    view.current = next;
    const element = layer.current;
    if (element) {
      element.classList.toggle('pd-zoom-glide', glide);
      element.style.transform = `translate(${next.x * 100}%, ${next.y * 100}%) scale(${next.scale})`;
    }
    // Zoomed, a touch moves the board; at the whole board it scrolls the page as usual.
    if (frame.current) frame.current.style.touchAction = next.scale > 1 ? 'none' : 'pan-x pan-y';
  }, []);

  useEffect(() => {
    show({ scale: 1, x: 0, y: 0 });
  }, [resetKey, show]);

  /** A client point as window fractions. */
  const local = (clientX: number, clientY: number): Point => {
    const rect = frame.current!.getBoundingClientRect();
    return { x: (clientX - rect.left) / rect.width, y: (clientY - rect.top) / rect.width };
  };

  // The wheel needs a listener that may cancel the page's scroll (React's is passive).
  useEffect(() => {
    const element = frame.current;
    if (!element) return;
    const onWheel = (event: WheelEvent) => {
      const current = view.current;
      if (event.ctrlKey || event.metaKey) {
        event.preventDefault();
        const at = local(event.clientX, event.clientY);
        // A mouse wheel's notch (deltaY 100) is about one press of Zoom in; a trackpad pinch
        // sends many small steps.
        show(
          zoomAround(
            current,
            current.scale * Math.exp(-event.deltaY * 0.005),
            at.x,
            at.y,
            maxScale,
          ),
        );
      } else if (current.scale > 1) {
        event.preventDefault();
        const width = element.getBoundingClientRect().width;
        show(
          clamp(
            {
              ...current,
              x: current.x - event.deltaX / width,
              y: current.y - event.deltaY / width,
            },
            maxScale,
          ),
        );
      }
    };
    element.addEventListener('wheel', onWheel, { passive: false });
    return () => element.removeEventListener('wheel', onWheel);
  }, [maxScale, show]);

  /** Starts the gesture again from here, for the fingers now down. */
  const restart = () => {
    const points = [...pointers.current.values()];
    if (points.length === 0) {
      start.current = null;
      return;
    }
    const at = {
      x: points.reduce((sum, p) => sum + p.x, 0) / points.length,
      y: points.reduce((sum, p) => sum + p.y, 0) / points.length,
    };
    const spread =
      points.length > 1 ? Math.hypot(points[0]!.x - points[1]!.x, points[0]!.y - points[1]!.y) : 0;
    start.current = { view: view.current, at, spread };
  };

  const onPointerDown = (event: ReactPointerEvent<HTMLDivElement>) => {
    if (event.pointerType === 'mouse' && event.button !== 0) return;
    if (pointers.current.size === 0) moved.current = false;
    pointers.current.set(event.pointerId, local(event.clientX, event.clientY));
    restart();
  };

  const onPointerMove = (event: ReactPointerEvent<HTMLDivElement>) => {
    if (!pointers.current.has(event.pointerId) || !start.current) return;
    pointers.current.set(event.pointerId, local(event.clientX, event.clientY));
    const points = [...pointers.current.values()];
    const from = start.current;
    const at = {
      x: points.reduce((sum, p) => sum + p.x, 0) / points.length,
      y: points.reduce((sum, p) => sum + p.y, 0) / points.length,
    };
    const width = frame.current!.getBoundingClientRect().width;
    if (Math.hypot(at.x - from.at.x, at.y - from.at.y) * width > DRAG) moved.current = true;
    if (points.length > 1 && from.spread > 0) {
      moved.current = true;
      const spread = Math.hypot(points[0]!.x - points[1]!.x, points[0]!.y - points[1]!.y);
      // The board point under the fingers' midpoint at the start stays under their midpoint.
      const scale = Math.min(maxScale, Math.max(1, (from.view.scale * spread) / from.spread));
      const bu = (from.at.x - from.view.x) / from.view.scale;
      const bv = (from.at.y - from.view.y) / from.view.scale;
      show(clamp({ scale, x: at.x - bu * scale, y: at.y - bv * scale }, maxScale));
    } else if (moved.current && from.view.scale > 1) {
      show(
        clamp(
          { ...from.view, x: from.view.x + at.x - from.at.x, y: from.view.y + at.y - from.at.y },
          maxScale,
        ),
      );
    }
  };

  const onPointerUp = (event: ReactPointerEvent<HTMLDivElement>) => {
    if (!pointers.current.delete(event.pointerId)) return;
    restart();
  };

  const zoomBy = (factor: number) =>
    show(zoomAround(view.current, view.current.scale * factor, 0.5, 0.5, maxScale), true);

  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    if (event.ctrlKey || event.metaKey || event.altKey) return;
    if (event.key === '+' || event.key === '=') zoomBy(STEP);
    else if (event.key === '-') zoomBy(1 / STEP);
    else if (event.key === '0') show({ scale: 1, x: 0, y: 0 }, true);
    else return;
    event.preventDefault();
  };

  return (
    <div className="relative w-full">
      <div
        ref={frame}
        role="group"
        aria-label={label}
        tabIndex={0}
        className="aspect-square w-full overflow-hidden rounded-2xl select-none"
        // The board moves by its transform only: focusing a line button outside the view would
        // otherwise scroll this window and throw the two out of step.
        onScroll={(event) => {
          event.currentTarget.scrollTop = 0;
          event.currentTarget.scrollLeft = 0;
        }}
        // Tabbing to a line out of view brings it to the middle.
        onFocus={(event) => {
          const element = event.currentTarget;
          element.scrollTop = 0;
          element.scrollLeft = 0;
          if (event.target === element || view.current.scale === 1) return;
          const box = event.target.getBoundingClientRect();
          const at = local(box.left + box.width / 2, box.top + box.height / 2);
          if (at.x > 0.1 && at.x < 0.9 && at.y > 0.1 && at.y < 0.9) return;
          const current = view.current;
          show(
            clamp({ ...current, x: current.x + 0.5 - at.x, y: current.y + 0.5 - at.y }, maxScale),
            true,
          );
        }}
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={onPointerUp}
        onPointerCancel={onPointerUp}
        onPointerLeave={onPointerUp}
        onKeyDown={onKeyDown}
        // A drag that ends on the board is not a click on it.
        onClickCapture={(event) => {
          if (!moved.current) return;
          moved.current = false;
          event.stopPropagation();
          event.preventDefault();
        }}
      >
        <div ref={layer} className="origin-top-left">
          {children}
        </div>
      </div>
      <div className="absolute right-3 bottom-3 flex flex-col gap-2">
        <IconButton
          aria-label="Zoom in (+)"
          className="pd-floating size-9"
          onClick={() => zoomBy(STEP)}
        >
          <ZoomIn className="size-5" aria-hidden />
        </IconButton>
        <IconButton
          aria-label="Zoom out (−)"
          className="pd-floating size-9"
          onClick={() => zoomBy(1 / STEP)}
        >
          <ZoomOut className="size-5" aria-hidden />
        </IconButton>
        <IconButton
          aria-label="Show the whole board (0)"
          className="pd-floating size-9"
          onClick={() => show({ scale: 1, x: 0, y: 0 }, true)}
        >
          <Shrink className="size-5" aria-hidden />
        </IconButton>
      </div>
    </div>
  );
}
