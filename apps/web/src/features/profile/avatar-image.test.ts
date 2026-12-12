import { describe, expect, it } from 'vitest';

import { bytesToBase64, cropFor, scaleSteps } from './avatar-image';

describe('profile picture framing', () => {
  it('starts on the centred square of the short side', () => {
    expect(cropFor(1200, 800, 1, { x: 0, y: 0 })).toEqual({ x: 200, y: 0, side: 800 });
    expect(cropFor(800, 1200, 1, { x: 0, y: 0 })).toEqual({ x: 0, y: 200, side: 800 });
  });

  it('zooms into the middle and keeps the square inside the photo', () => {
    expect(cropFor(1000, 1000, 2, { x: 0, y: 0 })).toEqual({ x: 250, y: 250, side: 500 });
    expect(cropFor(1000, 1000, 2, { x: 9999, y: -9999 })).toEqual({ x: 500, y: 0, side: 500 });
    expect(cropFor(1200, 800, 1, { x: 0, y: 300 })).toEqual({ x: 200, y: 0, side: 800 });
  });

  it('scales down in steps of at most 2×, ending on the target', () => {
    expect(scaleSteps(2000, 500)).toEqual([1000, 500]);
    expect(scaleSteps(4000, 500)).toEqual([2000, 1000, 500]);
    expect(scaleSteps(900, 500)).toEqual([500]);
    expect(scaleSteps(500, 100)).toEqual([250, 125, 100]);
    expect(scaleSteps(300, 300)).toEqual([300]);
  });

  it('writes base64 in chunks, the same as one go', () => {
    const bytes = new Uint8Array(100_000).map((_, i) => (i * 7) % 256);
    expect(bytesToBase64(bytes)).toBe(Buffer.from(bytes).toString('base64'));
  });
});
