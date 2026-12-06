/**
 * Wi-Fi Direct pulls (Phase 52, ADR 0056 §8) over in-memory sockets, with real STREAM
 * ciphertext: a socket must open with a live offer's token; several receivers pull at once up
 * to the limit; a cut resumes from the stored chunks; a spent, expired or foreign token gets
 * nothing.
 */
import { beforeAll, describe, expect, it } from 'vitest';

import { encryptStream, type EncryptedAttachment } from '@pingdost/attachments';
import { createWasmCryptoProvider, type CryptoProvider } from '@pingdost/crypto';
import { uuidv7 } from '@pingdost/protocol';

import { concatBytes } from './bytes';
import {
  NEARBY_TOKEN_BYTES,
  NearbyShareHost,
  pullNearby,
  socketPipe,
  type NearbyServeEvent,
} from './nearby';
import { READ_AHEAD_BYTES } from './protocol';
import { frameSocketPair, MemorySink, memorySource } from './testing';
import { TransferError, type FileSource } from './types';

let crypto: CryptoProvider;
beforeAll(async () => {
  crypto = await createWasmCryptoProvider();
});

async function* pieces(data: Uint8Array): AsyncGenerator<Uint8Array> {
  for (let i = 0; i < data.length; i += 100_000) {
    await Promise.resolve();
    yield data.subarray(i, i + 100_000);
  }
}

async function encrypt(size: number) {
  const plaintext = Uint8Array.from({ length: size }, (_, i) => (i * 7 + 3) & 255);
  const stream = encryptStream(crypto, pieces(plaintext));
  const parts: Uint8Array[] = [];
  for (;;) {
    const next = await stream.next();
    if (next.done) {
      const encrypted: EncryptedAttachment = next.value;
      return {
        encrypted,
        ciphertext: concatBytes(parts),
        hashes: concatBytes(encrypted.chunkHashes),
      };
    }
    parts.push(next.value);
  }
}

type File = Awaited<ReturnType<typeof encrypt>>;

const token = (fill: number) => new Uint8Array(NEARBY_TOKEN_BYTES).fill(fill);

function hostWith(file: File, offers: { fill: number; deviceId: string }[], maxActive = 3) {
  const events: NearbyServeEvent[] = [];
  const host = new NearbyShareHost({ maxActive, onEvent: (e) => events.push(e) });
  const attachmentId = uuidv7();
  for (const { fill, deviceId } of offers) {
    host.add({
      token: token(fill),
      attachmentId,
      deviceId,
      expiresAt: Date.now() + 60_000,
      source: () => slow(memorySource(file.ciphertext, file.hashes)),
    });
  }
  return { host, events, attachmentId };
}

/** Each chunk takes a moment, as reading and encrypting a real file does. */
function slow(source: FileSource): FileSource {
  return {
    ...source,
    readChunk: async (index) => {
      await new Promise((resolve) => setTimeout(resolve, 2));
      return source.readChunk(index);
    },
  };
}

async function until(check: () => boolean): Promise<void> {
  for (let i = 0; i < 500 && !check(); i++) await new Promise((r) => setTimeout(r, 5));
  expect(check()).toBe(true);
}

/** One receiver joins: a socket to the host, then hello and the pull. */
function join(
  host: NearbyShareHost,
  file: File,
  attachmentId: string,
  fill: number,
  sink?: MemorySink,
) {
  const [mine, theirs] = frameSocketPair();
  void host.accept(socketPipe(theirs));
  const into =
    sink ??
    new MemorySink({
      sha256: (d) => crypto.sha256(d),
      ciphertextSha256: file.encrypted.ciphertextSha256,
    });
  const pipe = socketPipe(mine);
  const pulled = pullNearby(pipe, token(fill), {
    attachmentId,
    chunkCount: file.encrypted.chunkCount,
    ciphertextSize: file.encrypted.ciphertextSize,
    chunkHashListSha256: file.encrypted.chunkHashListSha256,
    sink: into,
    sha256: (d) => crypto.sha256(d),
  }).finally(() => pipe.close());
  pulled.catch(() => undefined);
  return { pulled, sink: into, socket: mine, hostSocket: theirs };
}

describe('Wi-Fi Direct pulls', () => {
  it('serves a receiver whose hello carries its token, then spends the token', async () => {
    const file = await encrypt(700_000);
    const { host, events, attachmentId } = setupOne(file);
    const { pulled, sink } = join(host, file, attachmentId, 1);
    await pulled;
    expect(Buffer.from(sink.bytes()).equals(Buffer.from(file.ciphertext))).toBe(true);
    await until(() => events.at(-1)?.state === 'done');
    expect(events.at(-1)).toMatchObject({ deviceId: 'bob-phone' });
    expect(host.size).toBe(0);
    // Asked again with the spent token: refused.
    await expect(join(host, file, attachmentId, 1).pulled).rejects.toMatchObject({
      code: 'refused',
      reason: 'not_allowed',
    });
  });

  it('refuses a token it never gave and an expired offer', async () => {
    const file = await encrypt(10_000);
    const { host, attachmentId } = setupOne(file);
    await expect(join(host, file, attachmentId, 9).pulled).rejects.toMatchObject({
      reason: 'not_allowed',
    });
    const late = new NearbyShareHost({ now: () => Date.now() + 120_000 });
    late.add({
      token: token(1),
      attachmentId,
      deviceId: 'bob-phone',
      expiresAt: Date.now() + 60_000,
      source: () => memorySource(file.ciphertext, file.hashes),
    });
    await expect(join(late, file, attachmentId, 1).pulled).rejects.toMatchObject({
      reason: 'not_allowed',
    });
  });

  it('serves several receivers at once, and refuses one past the limit as busy', async () => {
    const file = await encrypt(1_500_000);
    const { host, attachmentId } = hostWith(
      file,
      [
        { fill: 1, deviceId: 'bob-phone' },
        { fill: 2, deviceId: 'carol-phone' },
        { fill: 3, deviceId: 'dave-phone' },
      ],
      2,
    );
    const bob = join(host, file, attachmentId, 1);
    const carol = join(host, file, attachmentId, 2);
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(host.active).toBe(2);
    const dave = join(host, file, attachmentId, 3);
    await expect(dave.pulled).rejects.toMatchObject({ code: 'refused', reason: 'busy' });
    await Promise.all([bob.pulled, carol.pulled]);
    // Dave joins again once a slot is free.
    const again = join(host, file, attachmentId, 3);
    await again.pulled;
    for (const r of [bob, carol, again]) {
      expect(Buffer.from(r.sink.bytes()).equals(Buffer.from(file.ciphertext))).toBe(true);
    }
  });

  it('resumes after a cut from the chunks already stored', async () => {
    const file = await encrypt(2_000_000);
    const { host, attachmentId } = setupOne(file);
    const sink = new MemorySink({
      sha256: (d) => crypto.sha256(d),
      ciphertextSha256: file.encrypted.ciphertextSha256,
    });
    const first = join(host, file, attachmentId, 1, sink);
    first.hostSocket.cutAfterBytes = 900_000;
    await expect(first.pulled).rejects.toBeInstanceOf(TransferError);
    const kept = sink.chunks.length;
    expect(kept).toBeGreaterThan(5);
    const second = join(host, file, attachmentId, 1, sink);
    await second.pulled;
    expect(Buffer.from(sink.bytes()).equals(Buffer.from(file.ciphertext))).toBe(true);
    // The second socket started where the first stopped.
    const sent = second.hostSocket.bytes;
    expect(sent).toBeLessThan(file.ciphertext.length - kept * 60_000);
  });

  it('gives up on a receiver that vanished without closing, and frees its slot', async () => {
    // Found on two phones: Wi-Fi off at the receiver leaves the sender's TCP write hanging (no
    // FIN), so the sender showed "Sending 29%" for minutes and kept the pull's slot.
    const file = await encrypt(3_000_000);
    const { host, events, attachmentId } = setupOne(file);
    const [mine, theirs] = frameSocketPair();
    theirs.vanishAfterBytes = 900_000;
    void host.accept(socketPipe(theirs, { stallMs: 200 }));
    const pipe = socketPipe(mine);
    const pulled = pullNearby(pipe, token(1), {
      attachmentId,
      chunkCount: file.encrypted.chunkCount,
      ciphertextSize: file.encrypted.ciphertextSize,
      chunkHashListSha256: file.encrypted.chunkHashListSha256,
      sink: new MemorySink({
        sha256: (d) => crypto.sha256(d),
        ciphertextSha256: file.encrypted.ciphertextSha256,
      }),
      sha256: (d) => crypto.sha256(d),
    });
    pulled.catch(() => undefined);
    await until(() => events.at(-1)?.state === 'failed');
    expect(events.at(-1)?.error).toMatchObject({ code: 'lost' });
    expect(theirs.closed).toBe(true);
    expect(host.active).toBe(0);
    // The offer stays: the receiver can come back and resume.
    expect(host.size).toBe(1);
    pipe.close();
    await expect(pulled).rejects.toBeInstanceOf(TransferError);
  });

  it('stops reading while the receiver stores slower than the link brings', async () => {
    // Found on two phones: a 1 GB pull read everything into memory at link speed while storing
    // at half of it, and the sender, finished early, gave up waiting for `done`.
    const file = await encrypt(12_000_000);
    // A source at full speed: the link outruns the receiver's storing.
    const host = new NearbyShareHost();
    const attachmentId = uuidv7();
    host.add({
      token: token(1),
      attachmentId,
      deviceId: 'bob-phone',
      expiresAt: Date.now() + 60_000,
      source: () => memorySource(file.ciphertext, file.hashes),
    });
    const [mine, theirs] = frameSocketPair();
    void host.accept(socketPipe(theirs));
    let read = 0;
    let ahead = 0;
    const sink = new MemorySink({
      sha256: (d) => crypto.sha256(d),
      ciphertextSha256: file.encrypted.ciphertextSha256,
    });
    const store = sink.write.bind(sink);
    let stored = 0;
    sink.write = async (index, data) => {
      await new Promise((resolve) => setTimeout(resolve, 15));
      stored += data.length;
      return store(index, data);
    };
    // At most 1 MiB per read, like the native module's batches: the rest waits in the "kernel".
    const take = mine.read.bind(mine);
    let backlog: Uint8Array[] = [];
    let ended = false;
    mine.read = async () => {
      if (backlog.length === 0 && !ended) {
        const got = await take();
        if (got === null) ended = true;
        else backlog = got;
      }
      if (backlog.length === 0) return null;
      const out: Uint8Array[] = [];
      let size = 0;
      while (backlog.length > 0 && (out.length === 0 || size < 1_048_576)) {
        const frame = backlog.shift()!;
        out.push(frame);
        size += frame.length;
      }
      read += size;
      ahead = Math.max(ahead, read - stored);
      return out;
    };
    const pipe = socketPipe(mine);
    await pullNearby(pipe, token(1), {
      attachmentId,
      chunkCount: file.encrypted.chunkCount,
      ciphertextSize: file.encrypted.ciphertextSize,
      chunkHashListSha256: file.encrypted.chunkHashListSha256,
      sink,
      sha256: (d) => crypto.sha256(d),
    }).finally(() => pipe.close());
    expect(Buffer.from(sink.bytes()).equals(Buffer.from(file.ciphertext))).toBe(true);
    // The read-ahead limit plus one batch from the sender, never the whole file.
    expect(ahead).toBeLessThan(READ_AHEAD_BYTES + 2 * 1_048_576);
  });

  it('keeps a slow but moving socket open', async () => {
    const file = await encrypt(1_500_000);
    const { host, attachmentId } = setupOne(file);
    const [mine, theirs] = frameSocketPair();
    // Every write takes 30 ms, well under the stall limit: never a stall.
    const write = theirs.write.bind(theirs);
    theirs.write = async (frames) => {
      await new Promise((resolve) => setTimeout(resolve, 30));
      return write(frames);
    };
    void host.accept(socketPipe(theirs, { stallMs: 200 }));
    const sink = new MemorySink({
      sha256: (d) => crypto.sha256(d),
      ciphertextSha256: file.encrypted.ciphertextSha256,
    });
    const pipe = socketPipe(mine);
    await pullNearby(pipe, token(1), {
      attachmentId,
      chunkCount: file.encrypted.chunkCount,
      ciphertextSize: file.encrypted.ciphertextSize,
      chunkHashListSha256: file.encrypted.chunkHashListSha256,
      sink,
      sha256: (d) => crypto.sha256(d),
    }).finally(() => pipe.close());
    expect(Buffer.from(sink.bytes()).equals(Buffer.from(file.ciphertext))).toBe(true);
  });

  it('closes every socket when the group closes', async () => {
    const file = await encrypt(3_000_000);
    const { host, attachmentId } = setupOne(file);
    const { pulled } = join(host, file, attachmentId, 1);
    await new Promise((resolve) => setTimeout(resolve, 10));
    host.close();
    await expect(pulled).rejects.toMatchObject({ code: 'lost' });
    expect(host.size).toBe(0);
  });
});

function setupOne(file: File) {
  return hostWith(file, [{ fill: 1, deviceId: 'bob-phone' }]);
}
