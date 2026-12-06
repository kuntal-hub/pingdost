/**
 * The pull protocol on in-memory pipes (ADR 0056 §3), with the real attachment encryption:
 * whole files of awkward sizes, resume, a tampered chunk or hash list, a changed original,
 * and the plaintext source matching the stream encryptor byte for byte.
 */
import { beforeAll, describe, expect, it } from 'vitest';

import { CHUNK_SIZE, encryptStream, type EncryptedAttachment } from '@pingdost/attachments';
import { createWasmCryptoProvider, type CryptoProvider } from '@pingdost/crypto';
import { uuidv7 } from '@pingdost/protocol';

import { concatBytes } from './bytes';
import { ACK_WINDOW_CHUNKS, fetchFile, serveFile } from './protocol';
import { plaintextSource } from './sources';
import { MemorySink, memorySource, pipePair } from './testing';
import { TransferError, type FileSource, type Pipe } from './types';

let crypto: CryptoProvider;

beforeAll(async () => {
  crypto = await createWasmCryptoProvider();
});

const fileBytes = (size: number) =>
  Uint8Array.from({ length: size }, (_, i) => (i * 131 + 17) & 255);

async function* pieces(data: Uint8Array, size = 100_000): AsyncGenerator<Uint8Array> {
  for (let i = 0; i < data.length; i += size) {
    await Promise.resolve();
    yield data.subarray(i, i + size);
  }
  if (data.length === 0) yield new Uint8Array(0);
}

interface Encrypted {
  plaintext: Uint8Array;
  ciphertext: Uint8Array;
  encrypted: EncryptedAttachment;
  hashes: Uint8Array;
}

async function encrypt(size: number): Promise<Encrypted> {
  const plaintext = fileBytes(size);
  const stream = encryptStream(crypto, pieces(plaintext));
  const parts: Uint8Array[] = [];
  for (;;) {
    const next = await stream.next();
    if (next.done) {
      return {
        plaintext,
        ciphertext: concatBytes(parts),
        encrypted: next.value,
        hashes: concatBytes(next.value.chunkHashes),
      };
    }
    parts.push(next.value);
  }
}

function transfer(
  file: Encrypted,
  source: FileSource,
  sink: MemorySink,
  pipes: [Pipe, Pipe] = pipePair(),
  attachmentId = uuidv7(),
) {
  const [up, down] = pipes;
  const served = serveFile(up, { attachmentId, source });
  const fetched = fetchFile(down, {
    attachmentId,
    chunkCount: file.encrypted.chunkCount,
    ciphertextSize: file.encrypted.ciphertextSize,
    chunkHashListSha256: file.encrypted.chunkHashListSha256,
    sink,
    sha256: (d) => crypto.sha256(d),
  });
  served.catch(() => undefined);
  fetched.catch(() => undefined);
  return { served, fetched, up, down };
}

const sinkFor = (file: Encrypted) =>
  new MemorySink({
    sha256: (d) => crypto.sha256(d),
    ciphertextSha256: file.encrypted.ciphertextSha256,
  });

describe('pull protocol', () => {
  it.each([0, 1, CHUNK_SIZE, CHUNK_SIZE + 1, 3 * CHUNK_SIZE + 999])(
    'moves a %i-byte file whole and checked',
    async (size) => {
      const file = await encrypt(size);
      const sink = sinkFor(file);
      const { served, fetched } = transfer(file, memorySource(file.ciphertext, file.hashes), sink);
      await Promise.all([served, fetched]);
      expect(sink.finished).toBe(true);
      expect(Buffer.from(sink.bytes()).equals(Buffer.from(file.ciphertext))).toBe(true);
    },
  );

  it('never sends more than the ack window ahead of what the receiver stored', async () => {
    // Found with a browser and a phone: the browser sent 157 MB in a minute, the phone stored
    // it at 1.3 MB/s, and the browser gave up waiting for `done` long before it came.
    const file = await encrypt(ACK_WINDOW_CHUNKS * 2 * CHUNK_SIZE + 77);
    const sink = sinkFor(file);
    let stored = 0;
    let ahead = 0;
    const write = sink.write.bind(sink);
    sink.write = async (index, data) => {
      await new Promise((resolve) => setTimeout(resolve, 1));
      await write(index, data);
      stored = index + 1;
    };
    const source = memorySource(file.ciphertext, file.hashes);
    const watched: FileSource = {
      ...source,
      readChunk: (index) => {
        ahead = Math.max(ahead, index - stored);
        return source.readChunk(index);
      },
    };
    const { served, fetched } = transfer(file, watched, sink);
    await Promise.all([served, fetched]);
    expect(ahead).toBeLessThanOrEqual(ACK_WINDOW_CHUNKS);
    expect(ahead).toBeGreaterThan(ACK_WINDOW_CHUNKS / 2);
    expect(Buffer.from(sink.bytes()).equals(Buffer.from(file.ciphertext))).toBe(true);
  });

  it('says its want again when the source never got it', async () => {
    // react-native-webrtc dropped the first message on a channel the browser opened.
    const file = await encrypt(2 * CHUNK_SIZE + 3);
    const sink = sinkFor(file);
    const [up, down] = pipePair();
    let dropped = false;
    const deaf: Pipe = {
      get bufferedAmount() {
        return up.bufferedAmount;
      },
      get closed() {
        return up.closed;
      },
      send: (frame) => up.send(frame),
      drained: (bytes) => up.drained(bytes),
      onClose: (listener) => up.onClose(listener),
      close: () => up.close(),
      onFrame: (listener) =>
        up.onFrame((frame) => {
          if (!dropped) {
            dropped = true;
            return;
          }
          listener(frame);
        }),
    };
    const { served, fetched } = transfer(file, memorySource(file.ciphertext, file.hashes), sink, [
      deaf,
      down,
    ]);
    await Promise.all([served, fetched]);
    expect(dropped).toBe(true);
    expect(Buffer.from(sink.bytes()).equals(Buffer.from(file.ciphertext))).toBe(true);
  });

  it('finishes a pull whose chunks were all stored but whose done was lost', async () => {
    const file = await encrypt(3 * CHUNK_SIZE + 10);
    const sink = sinkFor(file);
    const first = transfer(file, memorySource(file.ciphertext, file.hashes), sink);
    const finish = sink.finish.bind(sink);
    sink.finish = () => {
      first.down.close();
      return Promise.reject(new TransferError('lost'));
    };
    await expect(first.fetched).rejects.toBeInstanceOf(TransferError);
    await expect(first.served).rejects.toBeInstanceOf(TransferError);
    expect(await sink.have()).toBe(file.encrypted.chunkCount);
    sink.finish = finish;
    const second = transfer(file, memorySource(file.ciphertext, file.hashes), sink);
    await Promise.all([second.served, second.fetched]);
    expect(sink.finished).toBe(true);
  });

  it('resumes from the first chunk the receiver lacks', async () => {
    const file = await encrypt(10 * CHUNK_SIZE + 5);
    const sink = sinkFor(file);
    // The first pull dies after four chunks were stored.
    const first = transfer(file, memorySource(file.ciphertext, file.hashes), sink);
    const originalWrite = sink.write.bind(sink);
    sink.write = async (index, data) => {
      await originalWrite(index, data);
      if (index === 3) first.down.close();
    };
    await expect(first.fetched).rejects.toMatchObject({ code: 'lost' });
    await expect(first.served).rejects.toBeInstanceOf(TransferError);
    expect(await sink.have()).toBe(4);
    sink.write = originalWrite;

    const served: number[] = [];
    const source = memorySource(file.ciphertext, file.hashes);
    const counting: FileSource = {
      ...source,
      readChunk: (index) => {
        served.push(index);
        return source.readChunk(index);
      },
    };
    const second = transfer(file, counting, sink);
    await Promise.all([second.served, second.fetched]);
    expect(served[0]).toBe(4);
    expect(Buffer.from(sink.bytes()).equals(Buffer.from(file.ciphertext))).toBe(true);
  });

  it('refuses a tampered chunk and a hash list that does not match the manifest', async () => {
    const file = await encrypt(3 * CHUNK_SIZE);
    const tampered = file.ciphertext.slice();
    tampered[CHUNK_SIZE + 100] = (tampered[CHUNK_SIZE + 100] ?? 0) ^ 1;
    const sink = sinkFor(file);
    const bad = transfer(file, memorySource(tampered, file.hashes), sink);
    await expect(bad.fetched).rejects.toMatchObject({ code: 'invalid' });
    await expect(bad.served).rejects.toMatchObject({ code: 'refused', reason: 'failed' });
    // Nothing unchecked was kept: only the chunk before the bad one.
    expect(await sink.have()).toBe(1);

    const wrongList = file.hashes.slice();
    wrongList[5] = (wrongList[5] ?? 0) ^ 1;
    const other = transfer(file, memorySource(file.ciphertext, wrongList), sinkFor(file));
    await expect(other.fetched).rejects.toMatchObject({ code: 'invalid' });
  });

  it('answers a request for another attachment with not_found', async () => {
    const file = await encrypt(100);
    const [up, down] = pipePair();
    const served = serveFile(up, {
      attachmentId: uuidv7(),
      source: memorySource(file.ciphertext, file.hashes),
    });
    const fetched = fetchFile(down, {
      attachmentId: uuidv7(),
      chunkCount: 1,
      ciphertextSize: file.encrypted.ciphertextSize,
      chunkHashListSha256: file.encrypted.chunkHashListSha256,
      sink: sinkFor(file),
      sha256: (d) => crypto.sha256(d),
    });
    served.catch(() => undefined);
    fetched.catch(() => undefined);
    await expect(fetched).rejects.toMatchObject({ code: 'refused', reason: 'not_found' });
    await expect(served).rejects.toMatchObject({ reason: 'not_found' });
  });
});

describe('plaintext source', () => {
  it('re-creates the stream ciphertext from the original, chunk by chunk', async () => {
    const file = await encrypt(5 * CHUNK_SIZE + 321);
    const source = plaintextSource(crypto, {
      key: file.encrypted.key,
      noncePrefix: file.encrypted.noncePrefix,
      plaintextSize: file.plaintext.length,
      chunkHashes: file.hashes,
      read: (offset, length) => Promise.resolve(file.plaintext.slice(offset, offset + length)),
    });
    expect(source.ciphertextSize).toBe(file.ciphertext.length);
    const sink = sinkFor(file);
    const { served, fetched } = transfer(file, source, sink);
    await Promise.all([served, fetched]);
    expect(Buffer.from(sink.bytes()).equals(Buffer.from(file.ciphertext))).toBe(true);
  });

  it('reads from Node Buffer views of a bigger file', async () => {
    // A Buffer's `slice` is a view: the bindings must still pass only the chunk's bytes.
    const file = await encrypt(3 * CHUNK_SIZE + 10);
    const big = Buffer.concat([Buffer.alloc(1_000, 9), Buffer.from(file.plaintext)]);
    const source = plaintextSource(crypto, {
      key: file.encrypted.key,
      noncePrefix: file.encrypted.noncePrefix,
      plaintextSize: file.plaintext.length,
      chunkHashes: file.hashes,
      read: (offset, length) =>
        Promise.resolve(big.subarray(1_000 + offset, 1_000 + offset + length)),
    });
    const sink = sinkFor(file);
    const { served, fetched } = transfer(file, source, sink);
    await Promise.all([served, fetched]);
    expect(Buffer.from(sink.bytes()).equals(Buffer.from(file.ciphertext))).toBe(true);
  });

  it('stops as file_changed when the original changed, before anything different leaves', async () => {
    const file = await encrypt(4 * CHUNK_SIZE);
    const edited = file.plaintext.slice();
    edited[2 * CHUNK_SIZE + 7] = (edited[2 * CHUNK_SIZE + 7] ?? 0) ^ 0xff;
    const source = plaintextSource(crypto, {
      key: file.encrypted.key,
      noncePrefix: file.encrypted.noncePrefix,
      plaintextSize: file.plaintext.length,
      chunkHashes: file.hashes,
      read: (offset, length) => Promise.resolve(edited.slice(offset, offset + length)),
    });
    const sink = sinkFor(file);
    const { served, fetched } = transfer(file, source, sink);
    await expect(served).rejects.toMatchObject({ code: 'refused', reason: 'file_changed' });
    await expect(fetched).rejects.toMatchObject({ code: 'refused', reason: 'file_changed' });
    expect(await sink.have()).toBe(2);

    // A shorter file (truncated on disk) stops the same way.
    const short = plaintextSource(crypto, {
      key: file.encrypted.key,
      noncePrefix: file.encrypted.noncePrefix,
      plaintextSize: file.plaintext.length,
      chunkHashes: file.hashes,
      read: (offset, length) =>
        Promise.resolve(file.plaintext.slice(offset, Math.min(offset + length, CHUNK_SIZE))),
    });
    await expect(short.readChunk(1)).rejects.toMatchObject({ reason: 'file_changed' });
  });
});
