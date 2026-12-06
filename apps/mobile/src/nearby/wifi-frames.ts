// Frames on a Wi-Fi Direct socket (Phase 52, ADR 0056 §8): each is a 4-byte big-endian length
// and that many bytes, the same as `FrameCodec.kt` in modules/wifi-direct. JS sends a batch as
// one byte array and gets whole frames back the same way, so the bridge is crossed once per
// batch.

/** Matches `FrameReader.MAX_FRAME` on the native side. */
export const WIFI_MAX_FRAME = 1 << 20;

export function encodeFrames(frames: readonly Uint8Array[]): Uint8Array {
  const total = frames.reduce((sum, f) => sum + 4 + f.length, 0);
  const out = new Uint8Array(total);
  const view = new DataView(out.buffer);
  let at = 0;
  for (const frame of frames) {
    view.setUint32(at, frame.length);
    out.set(frame, at + 4);
    at += 4 + frame.length;
  }
  return out;
}

/** Whole frames from a batch the native side read; throws on a malformed batch. */
export function splitFrames(batch: Uint8Array): Uint8Array[] {
  const view = new DataView(batch.buffer, batch.byteOffset, batch.byteLength);
  const frames: Uint8Array[] = [];
  let at = 0;
  while (at < batch.length) {
    if (at + 4 > batch.length) throw new Error('a frame length was cut short');
    const length = view.getUint32(at);
    if (length > WIFI_MAX_FRAME) throw new Error('frame too large');
    if (at + 4 + length > batch.length) throw new Error('a frame was cut short');
    frames.push(batch.subarray(at + 4, at + 4 + length));
    at += 4 + length;
  }
  return frames;
}
