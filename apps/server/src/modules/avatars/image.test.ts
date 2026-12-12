// Real files from libwebp's cwebp/img2webp and libjpeg-turbo's cjpeg (test/fixtures/avatars).
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

import { describe, expect, it } from 'vitest';

import { inspectImage } from './image';

const fixture = (name: string) =>
  new Uint8Array(readFileSync(join(__dirname, '../../../test/fixtures/avatars', name)));

describe('inspectImage', () => {
  it.each([
    ['lossy-100.webp', 'image/webp', 100, 100], // VP8
    ['lossless-100.webp', 'image/webp', 100, 100], // VP8L
    ['lossy-40x30.webp', 'image/webp', 40, 30],
    ['alpha-20.webp', 'image/webp', 20, 20], // VP8X with alpha
    ['full-500.webp', 'image/webp', 500, 500],
    ['full-501.webp', 'image/webp', 501, 501],
    ['baseline-100.jpg', 'image/jpeg', 100, 100], // SOF0
    ['progressive-100.jpg', 'image/jpeg', 100, 100], // SOF2
    ['full-500.jpg', 'image/jpeg', 500, 500],
  ])('reads %s', (name, type, width, height) => {
    expect(inspectImage(fixture(name))).toEqual({ type, width, height });
  });

  it('refuses animated WebP', () => {
    expect(inspectImage(fixture('anim-100.webp'))).toBeUndefined();
  });

  it('refuses anything else', () => {
    const png = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13]);
    const svg = new TextEncoder().encode('<svg xmlns="http://www.w3.org/2000/svg"/>');
    for (const bytes of [png, svg, new Uint8Array(), new Uint8Array(64)]) {
      expect(inspectImage(bytes)).toBeUndefined();
    }
  });

  it('refuses cut-off files', () => {
    expect(inspectImage(fixture('lossy-100.webp').subarray(0, 20))).toBeUndefined();
    // A JPEG cut before its frame header.
    expect(inspectImage(fixture('baseline-100.jpg').subarray(0, 100))).toBeUndefined();
  });
});
