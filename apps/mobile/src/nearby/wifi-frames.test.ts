import { describe, expect, it } from 'vitest';

import { encodeFrames, splitFrames, WIFI_MAX_FRAME } from './wifi-frames';

const hex = (bytes: Uint8Array) => Buffer.from(bytes).toString('hex');

describe('Wi-Fi Direct frames', () => {
  it('encodes like the Kotlin side', () => {
    // The same vector is in modules/wifi-direct FrameCodecTest.encodesLikeTheJsSide.
    const encoded = encodeFrames([Uint8Array.of(1, 2, 3), new Uint8Array(0), Uint8Array.of(255)]);
    expect(hex(encoded)).toBe('00000003010203' + '00000000' + '00000001ff');
  });

  it('splits a batch back into its frames, also from a view into a larger buffer', () => {
    const frames = [new Uint8Array(5).fill(1), new Uint8Array(70_000).fill(7), new Uint8Array(0)];
    const encoded = encodeFrames(frames);
    const padded = new Uint8Array(encoded.length + 10);
    padded.set(encoded, 3);
    const split = splitFrames(padded.subarray(3, 3 + encoded.length));
    expect(split.map((f) => f.length)).toEqual([5, 70_000, 0]);
    expect(split[1]?.every((b) => b === 7)).toBe(true);
  });

  it('refuses cut-short and oversized frames', () => {
    const encoded = encodeFrames([new Uint8Array(100)]);
    expect(() => splitFrames(encoded.subarray(0, 50))).toThrow();
    expect(() => splitFrames(encoded.subarray(0, 2))).toThrow();
    const big = new Uint8Array(4);
    new DataView(big.buffer).setUint32(0, WIFI_MAX_FRAME + 1);
    expect(() => splitFrames(big)).toThrow('frame too large');
  });
});
