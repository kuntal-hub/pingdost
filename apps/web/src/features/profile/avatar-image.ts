// Profile pictures in the browser (ADR 0057): the user frames a square of the photo, then the
// square is scaled to at most 500×500 (never up), a 100×100 thumbnail is made from that, and both
// are saved as WebP (JPEG where the browser cannot write WebP: Safari). Re-drawing on a canvas
// also drops EXIF data such as the location.
import {
  AVATAR_MAX_BYTES,
  AVATAR_QUALITY,
  AVATAR_THUMB_MAX_BYTES,
  avatarSizes,
  type UploadAvatarRequest,
} from '@pingdost/shared-types';

/** The framed square, in the source image's pixels. */
export interface AvatarCrop {
  x: number;
  y: number;
  side: number;
}

export class AvatarImageError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'AvatarImageError';
  }
}

type AnyCanvas = OffscreenCanvas | HTMLCanvasElement;
type AnyContext = OffscreenCanvasRenderingContext2D | CanvasRenderingContext2D;

function canvas(side: number): { target: AnyCanvas; context: AnyContext } {
  let target: AnyCanvas;
  if (typeof OffscreenCanvas !== 'undefined') {
    target = new OffscreenCanvas(side, side);
  } else {
    target = document.createElement('canvas');
    target.width = side;
    target.height = side;
  }
  const context = target.getContext('2d') as AnyContext | null;
  if (!context) throw new AvatarImageError('This browser cannot edit pictures.');
  context.imageSmoothingEnabled = true;
  context.imageSmoothingQuality = 'high';
  return { target, context };
}

/**
 * Scales a square region down to `side` in halving steps: one big jump through a canvas skips
 * pixels and looks grainy, steps of at most 2× keep it smooth.
 */
export function scaleSteps(from: number, to: number): number[] {
  const steps: number[] = [];
  let side = from;
  while (side / 2 > to) {
    side = Math.round(side / 2);
    steps.push(side);
  }
  steps.push(to);
  return steps;
}

function drawSquare(source: CanvasImageSource, crop: AvatarCrop, side: number): AnyCanvas {
  let current: { image: CanvasImageSource; x: number; y: number; side: number } = {
    image: source,
    ...crop,
  };
  let last: AnyCanvas | undefined;
  for (const step of scaleSteps(crop.side, side)) {
    const { target, context } = canvas(step);
    context.drawImage(
      current.image,
      current.x,
      current.y,
      current.side,
      current.side,
      0,
      0,
      step,
      step,
    );
    current = { image: target, x: 0, y: 0, side: step };
    last = target;
  }
  return last!;
}

async function toBlob(target: AnyCanvas, type: string, quality: number): Promise<Blob> {
  if ('convertToBlob' in target) return target.convertToBlob({ type, quality });
  return new Promise((resolve, reject) =>
    target.toBlob(
      (blob) =>
        blob ? resolve(blob) : reject(new AvatarImageError('The picture could not be saved.')),
      type,
      quality,
    ),
  );
}

/** JPEG has no transparency: put the picture on white. */
function onWhite(source: AnyCanvas): AnyCanvas {
  const { target, context } = canvas(source.width);
  context.fillStyle = '#ffffff';
  context.fillRect(0, 0, source.width, source.width);
  context.drawImage(source, 0, 0);
  return target;
}

export function bytesToBase64(bytes: Uint8Array): string {
  let binary = '';
  for (let i = 0; i < bytes.length; i += 0x8000) {
    binary += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  }
  return btoa(binary);
}

async function encode(target: AnyCanvas, type: string, maxBytes: number): Promise<string> {
  for (const quality of [AVATAR_QUALITY, 0.7]) {
    const blob = await toBlob(target, type, quality);
    if (blob.size <= maxBytes) return bytesToBase64(new Uint8Array(await blob.arrayBuffer()));
  }
  throw new AvatarImageError('That picture is too detailed to use. Try another one.');
}

/** The picture and its thumbnail, ready to upload. */
export async function makeAvatar(
  source: CanvasImageSource,
  crop: AvatarCrop,
): Promise<UploadAvatarRequest> {
  const { full, thumb } = avatarSizes(Math.floor(crop.side));
  const fullCanvas = drawSquare(source, { ...crop, side: Math.floor(crop.side) }, full);
  // The thumbnail comes from the scaled picture, not the original.
  const thumbCanvas =
    thumb < full ? drawSquare(fullCanvas, { x: 0, y: 0, side: full }, thumb) : fullCanvas;
  // Browsers that cannot write WebP fall back to PNG: then both go as JPEG (one type for both).
  const probe = await toBlob(thumbCanvas, 'image/webp', AVATAR_QUALITY);
  const webp = probe.type === 'image/webp';
  const type = webp ? 'image/webp' : 'image/jpeg';
  return {
    full: await encode(webp ? fullCanvas : onWhite(fullCanvas), type, AVATAR_MAX_BYTES),
    thumb: await encode(webp ? thumbCanvas : onWhite(thumbCanvas), type, AVATAR_THUMB_MAX_BYTES),
  };
}

/** Where the framed square sits for a pan (`offset`, in source pixels from the centre) and zoom. */
export function cropFor(
  width: number,
  height: number,
  zoom: number,
  offset: { x: number; y: number },
): AvatarCrop {
  const side = Math.min(width, height) / zoom;
  const maxX = (width - side) / 2;
  const maxY = (height - side) / 2;
  const dx = Math.max(-maxX, Math.min(maxX, offset.x));
  const dy = Math.max(-maxY, Math.min(maxY, offset.y));
  return { x: maxX + dx, y: maxY + dy, side };
}
