/**
 * `channelPipe` over a bare fake channel: frames that arrive before anyone listens reach the
 * first listener, in order (a phone serving a browser dropped the browser's `want` this way).
 */
import { describe, expect, it } from 'vitest';

import { channelPipe, type ChannelHandlers, type DataChannelLike } from './webrtc';

function fakeChannel() {
  let handlers: ChannelHandlers | undefined;
  const channel: DataChannelLike = {
    readyState: 'open',
    bufferedAmount: 0,
    setLowThreshold: () => undefined,
    send: () => undefined,
    close: () => undefined,
    handlers: (next) => {
      handlers = next;
    },
  };
  return { channel, deliver: (byte: number) => handlers?.message(Uint8Array.of(byte)) };
}

describe('channelPipe', () => {
  it('keeps frames that came before the first listener and replays them in order', async () => {
    const { channel, deliver } = fakeChannel();
    const pipe = channelPipe(channel);
    deliver(1);
    deliver(2);
    const got: number[] = [];
    pipe.onFrame((frame) => got.push(frame[0]!));
    // A frame that arrives before the replay still comes after the queued ones.
    deliver(3);
    expect(got).toEqual([]);
    await Promise.resolve();
    deliver(4);
    expect(got).toEqual([1, 2, 3, 4]);
  });

  it('hands frames straight to a listener that was there first', () => {
    const { channel, deliver } = fakeChannel();
    const pipe = channelPipe(channel);
    const got: number[] = [];
    pipe.onFrame((frame) => got.push(frame[0]!));
    deliver(7);
    expect(got).toEqual([7]);
  });
});
