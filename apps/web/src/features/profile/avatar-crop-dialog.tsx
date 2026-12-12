// Framing a new profile picture (ADR 0057): drag (or arrow keys) to move, the slider, wheel or
// +/− to zoom; the mask shows the user's avatar shape. Save makes both sizes and uploads them.
import { ZoomIn, ZoomOut } from 'lucide-react';
import { useEffect, useRef, useState, type KeyboardEvent, type PointerEvent } from 'react';

import { Button } from '@/components/ui/button';
import { Alert } from '@/components/ui/card';
import { Dialog } from '@/components/ui/menu';
import { useAppearance } from '@/theme';
import { AVATAR_SIZE, type UploadAvatarRequest } from '@pingdost/shared-types';
import { avatarRadius } from '@pingdost/ui-tokens';

import { AvatarImageError, cropFor, makeAvatar } from './avatar-image';

/** The framing square on screen, in CSS pixels. */
const VIEW = 288;
const MAX_ZOOM = 4;
/** A decoded photo is kept at most this big on its short side (4× the picture: zoom room). */
const MAX_SOURCE = AVATAR_SIZE * MAX_ZOOM;

interface Loaded {
  bitmap: ImageBitmap;
  url: string;
}

async function load(file: File): Promise<Loaded> {
  let bitmap: ImageBitmap;
  try {
    bitmap = await createImageBitmap(file, { imageOrientation: 'from-image' });
  } catch {
    throw new AvatarImageError('That file is not a picture this browser can open.');
  }
  const short = Math.min(bitmap.width, bitmap.height);
  if (short > MAX_SOURCE) {
    const scale = MAX_SOURCE / short;
    const smaller = await createImageBitmap(bitmap, {
      resizeWidth: Math.round(bitmap.width * scale),
      resizeHeight: Math.round(bitmap.height * scale),
      resizeQuality: 'high',
    });
    bitmap.close();
    bitmap = smaller;
  }
  return { bitmap, url: URL.createObjectURL(file) };
}

export function AvatarCropDialog({
  file,
  onClose,
  onSave,
}: {
  /** The picked photo; the dialog is open while there is one. */
  file: File | null;
  onClose: () => void;
  onSave: (pictures: UploadAvatarRequest) => Promise<void>;
}) {
  const shape = useAppearance((state) => state.prefs.avatar);
  const [loaded, setLoaded] = useState<Loaded | null>(null);
  const [zoom, setZoom] = useState(1);
  const [offset, setOffset] = useState({ x: 0, y: 0 });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();
  const drag = useRef<{ x: number; y: number; start: { x: number; y: number } } | null>(null);

  useEffect(() => {
    if (!file) return;
    let current: Loaded | null = null;
    let cancelled = false;
    setLoaded(null);
    setZoom(1);
    setOffset({ x: 0, y: 0 });
    setError(undefined);
    load(file).then(
      (next) => {
        if (cancelled) {
          next.bitmap.close();
          URL.revokeObjectURL(next.url);
          return;
        }
        current = next;
        setLoaded(next);
      },
      (caught: unknown) =>
        setError(
          caught instanceof AvatarImageError ? caught.message : 'The picture could not be opened.',
        ),
    );
    return () => {
      cancelled = true;
      if (current) {
        current.bitmap.close();
        URL.revokeObjectURL(current.url);
      }
    };
  }, [file]);

  const width = loaded?.bitmap.width ?? 1;
  const height = loaded?.bitmap.height ?? 1;
  const crop = cropFor(width, height, zoom, offset);
  const scale = VIEW / crop.side;

  /** Moves or zooms, keeping the square inside the photo. */
  function frame(nextZoom: number, nextOffset: { x: number; y: number }) {
    const z = Math.max(1, Math.min(MAX_ZOOM, nextZoom));
    const c = cropFor(width, height, z, nextOffset);
    setZoom(z);
    setOffset({ x: c.x - (width - c.side) / 2, y: c.y - (height - c.side) / 2 });
  }

  function onPointerDown(event: PointerEvent<HTMLDivElement>) {
    event.currentTarget.setPointerCapture(event.pointerId);
    drag.current = { x: event.clientX, y: event.clientY, start: offset };
  }

  function onPointerMove(event: PointerEvent<HTMLDivElement>) {
    const from = drag.current;
    if (!from) return;
    frame(zoom, {
      x: from.start.x - (event.clientX - from.x) / scale,
      y: from.start.y - (event.clientY - from.y) / scale,
    });
  }

  function onKeyDown(event: KeyboardEvent<HTMLDivElement>) {
    const step = crop.side / 20;
    const moves: Record<string, [number, number]> = {
      ArrowLeft: [-step, 0],
      ArrowRight: [step, 0],
      ArrowUp: [0, -step],
      ArrowDown: [0, step],
    };
    const move = moves[event.key];
    if (move) {
      event.preventDefault();
      frame(zoom, { x: offset.x + move[0], y: offset.y + move[1] });
    } else if (event.key === '+' || event.key === '=') {
      frame(zoom * 1.1, offset);
    } else if (event.key === '-') {
      frame(zoom / 1.1, offset);
    }
  }

  async function save() {
    if (!loaded) return;
    setBusy(true);
    setError(undefined);
    try {
      await onSave(await makeAvatar(loaded.bitmap, crop));
    } catch (caught) {
      setError(
        caught instanceof AvatarImageError
          ? caught.message
          : 'The picture could not be uploaded. Check your internet connection.',
      );
    } finally {
      setBusy(false);
    }
  }

  return (
    <Dialog
      open={file !== null}
      onOpenChange={(open) => !open && !busy && onClose()}
      title="Frame your picture"
      description="Drag to move it. Zoom with the slider, the mouse wheel or the + and − keys."
    >
      <div className="flex flex-col items-center gap-4">
        <div
          role="group"
          tabIndex={0}
          aria-label="Picture framing. Arrow keys move it, plus and minus zoom."
          onPointerDown={onPointerDown}
          onPointerMove={onPointerMove}
          onPointerUp={() => (drag.current = null)}
          onPointerCancel={() => (drag.current = null)}
          onWheel={(event) => frame(zoom * (event.deltaY < 0 ? 1.08 : 1 / 1.08), offset)}
          onKeyDown={onKeyDown}
          className="relative cursor-grab touch-none overflow-hidden rounded-lg bg-raised select-none active:cursor-grabbing"
          style={{ width: VIEW, height: VIEW }}
        >
          {loaded && (
            <img
              src={loaded.url}
              alt=""
              draggable={false}
              className="absolute top-0 left-0 max-w-none origin-top-left"
              style={{
                width: width * scale,
                height: height * scale,
                transform: `translate(${-crop.x * scale}px, ${-crop.y * scale}px)`,
              }}
            />
          )}
          <div
            aria-hidden
            className="pointer-events-none absolute inset-0 shadow-[0_0_0_9999px_rgb(0_0_0/0.45)]"
            style={{ borderRadius: avatarRadius(shape, VIEW) }}
          />
        </div>
        <label className="flex w-full items-center gap-3">
          <ZoomOut aria-hidden size={18} className="text-muted" />
          <span className="sr-only">Zoom</span>
          <input
            type="range"
            min={1}
            max={MAX_ZOOM}
            step={0.01}
            value={zoom}
            disabled={!loaded}
            onChange={(event) => frame(Number(event.target.value), offset)}
            className="flex-1 accent-[rgb(var(--pd-accent))]"
          />
          <ZoomIn aria-hidden size={18} className="text-muted" />
        </label>
        {error && (
          <Alert tone="error" className="w-full">
            {error}
          </Alert>
        )}
        <div className="flex w-full justify-end gap-2">
          <Button variant="secondary" onClick={onClose} disabled={busy}>
            Cancel
          </Button>
          <Button onClick={() => void save()} disabled={busy || !loaded}>
            {busy ? 'Saving…' : 'Save picture'}
          </Button>
        </div>
      </div>
    </Dialog>
  );
}
