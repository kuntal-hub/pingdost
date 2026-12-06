/**
 * Direct files between two browsers (Phase 51, ADR 0056): two `WebDirect` runtimes with real
 * STREAM encryption (WASM) over @pingdost/file-transfer's fake signaling hub and WebRTC
 * network. The sender serves from its cache (small files) or from the picked `File` (big ones,
 * re-encrypted per chunk); the receiver stores small files in the cache and big ones in OPFS
 * segments (a fake store), and saves a big one by decrypting it in chunks.
 */
import { beforeAll, describe, expect, it } from 'vitest';

import { decryptStream, encryptStream } from '@pingdost/attachments';
import { createWasmCryptoProvider, type CryptoProvider } from '@pingdost/crypto';
import { FakeDirectNetwork, FakeFileSignalingHub } from '@pingdost/file-transfer/testing';
import {
  attachmentDecryptInput,
  type AttachmentInfo,
  type MessageEngine,
  type MessageRecord,
} from '@pingdost/message-engine';
import { toBase64, uuidv7 } from '@pingdost/protocol';
import { FileCache, PingdostDb, type SealedRecords } from '@pingdost/web-store';

import { MemoryBigStore } from './big-store';
import { joinHashes, WebDirect, type DirectSnapshot } from './runtime';
import { saveBigFile } from './save';

let provider: CryptoProvider;
beforeAll(async () => {
  provider = await createWasmCryptoProvider();
});

const MB = 1_048_576;
/** Files from 1 MB up count as big here (100 MB in the app). */
const BIG = MB;

function plaintextOf(size: number): Uint8Array {
  return new Uint8Array(size).map((_, i) => (i * 31 + (i >> 12)) % 256);
}

async function* chunksOf(data: Uint8Array): AsyncGenerator<Uint8Array> {
  for (let i = 0; i < data.length; i += MB) {
    await Promise.resolve();
    yield data.subarray(i, i + MB);
  }
}

/** Encrypts `plaintext` as Alice's browser sends it. */
async function encrypted(plaintext: Uint8Array, name: string) {
  const stream = encryptStream(provider, chunksOf(plaintext));
  const parts: Uint8Array[] = [];
  for (;;) {
    const step = await stream.next();
    if (step.done) {
      const e = step.value;
      const info: AttachmentInfo = {
        attachmentId: uuidv7(),
        key: toBase64(e.key),
        noncePrefix: toBase64(e.noncePrefix),
        plaintextSize: e.plaintextSize,
        chunkCount: e.chunkCount,
        ciphertextSize: e.ciphertextSize,
        mimeType: 'application/octet-stream',
        fileName: name,
        ciphertextSha256: toBase64(e.ciphertextSha256),
        chunkHashListSha256: toBase64(e.chunkHashListSha256),
        sourceDeviceId: 'alice-web',
        thumbnail: null,
      };
      return { info, ciphertext: Buffer.concat(parts), chunkHashes: joinHashes(e) };
    }
    parts.push(step.value.slice());
  }
}

function memoryRecords(): () => Promise<SealedRecords> {
  const map = new Map<string, unknown>();
  const records = {
    get: (id: string) => Promise.resolve(structuredClone(map.get(id))),
    put: (id: string, value: unknown) => {
      map.set(id, structuredClone(value));
      return Promise.resolve();
    },
    delete: (id: string) => {
      map.delete(id);
      return Promise.resolve();
    },
  } as unknown as SealedRecords;
  return () => Promise.resolve(records);
}

function setup() {
  const hub = new FakeFileSignalingHub();
  const network = new FakeDirectNetwork();
  const messages = new Map<string, MessageRecord>();
  const device = (userId: string, deviceId: string) => {
    const signaling = hub.device(userId, deviceId);
    const engine = {
      getMessage: (id: string) => Promise.resolve(messages.get(id)),
      sendFileSignal: (...args: Parameters<typeof signaling.send>) => signaling.send(...args),
      onFileSignal: (...args: Parameters<typeof signaling.onSignal>) => signaling.onSignal(...args),
    } as unknown as MessageEngine;
    const cache = new FileCache(new PingdostDb(`${deviceId}-${uuidv7()}`), Date.now, 256 * 1024);
    const big = new MemoryBigStore();
    const snapshots: DirectSnapshot[] = [];
    const direct = new WebDirect({
      engine,
      provider,
      self: { userId, deviceId },
      records: memoryRecords(),
      cache: () => cache,
      big,
      platform: network.platform(deviceId),
      relayOnly: () => false,
      announce: (s) => snapshots.push(s),
      announceMs: 0,
      bigBytes: BIG,
    });
    return { direct, cache, big, snapshots };
  };
  const alice = device('alice', 'alice-web');
  const bob = device('bob', 'bob-web');
  const message = (info: AttachmentInfo): MessageRecord => {
    const record = {
      messageId: uuidv7(),
      conversationId: 'chat-1',
      senderUserId: 'alice',
      senderDeviceId: 'alice-web',
      kind: 'attachment',
      attachment: info,
      expiresAt: null,
    } as unknown as MessageRecord;
    messages.set(record.messageId, record);
    return record;
  };
  return { hub, network, alice, bob, message };
}

async function cachedPlaintext(cache: FileCache, info: AttachmentInfo): Promise<Buffer> {
  const parts: Uint8Array[] = [];
  for await (const chunk of decryptStream(
    provider,
    attachmentDecryptInput(info),
    cache.read(info.attachmentId),
  )) {
    parts.push(chunk.slice());
  }
  return Buffer.concat(parts);
}

async function until(check: () => boolean, ms = 10_000): Promise<void> {
  const end = Date.now() + ms;
  while (!check()) {
    if (Date.now() > end) throw new Error('timed out');
    await new Promise((resolve) => setTimeout(resolve, 5));
  }
}

const bobFor = (bob: ReturnType<typeof setup>['bob'], id: string) =>
  bob.direct.snapshot().down.find((d) => d.attachmentId === id);

describe('direct files between browsers', () => {
  it('pulls a small file from the sender’s cache into the cache', async () => {
    const { alice, bob, message } = setup();
    const plain = plaintextOf(600_000);
    const { info, ciphertext, chunkHashes } = await encrypted(plain, 'notes.pdf');
    const writer = await alice.cache.writer(info.attachmentId, info.ciphertextSize, false);
    await writer.append(ciphertext);
    await writer.complete();
    const record = message(info);
    await alice.direct.share({
      message: record,
      info,
      role: 'file',
      chunkHashes,
      allowed: [{ userId: 'bob', deviceId: 'bob-web' }],
    });
    expect(alice.direct.keep().has(info.attachmentId)).toBe(true);

    await bob.direct.download(record, info, 'file');
    expect(await bob.cache.isComplete(info.attachmentId)).toBe(true);
    expect((await cachedPlaintext(bob.cache, info)).equals(Buffer.from(plain))).toBe(true);
    expect(bobFor(bob, info.attachmentId)).toMatchObject({ state: 'done', big: false });
    await until(() => alice.direct.snapshot().up[0]?.done === 1);
    expect(alice.direct.snapshot().up[0]).toMatchObject({ allowed: 1, done: 1, stopped: false });
  });

  it('serves a big file from the picked original, resumes after a cut, and saves it', async () => {
    const { alice, bob, network, message } = setup();
    const plain = plaintextOf(17 * MB);
    const { info, chunkHashes } = await encrypted(plain, 'movie.mp4');
    const record = message(info);
    await alice.direct.share({
      message: record,
      info,
      role: 'file',
      chunkHashes,
      allowed: [{ userId: 'bob', deviceId: 'bob-web' }],
      file: new File([plain as Uint8Array<ArrayBuffer>], 'movie.mp4'),
    });
    // The connection drops 6 MB in; the pull resumes by itself.
    network.cutAfterBytes = 6 * MB;
    await bob.direct.download(record, info, 'file');
    expect(network.cutAfterBytes).toBeUndefined();
    expect(bobFor(bob, info.attachmentId)).toMatchObject({ state: 'done', big: true });
    // Nothing went into the cache: OPFS holds it, in 16 MiB segments.
    expect(await bob.cache.storedBytes(info.attachmentId)).toBe(0);
    expect((await bob.big.segments(info.attachmentId)).length).toBe(2);

    let saved: File | undefined;
    const result = await saveBigFile(info.attachmentId, attachmentDecryptInput(info), 'movie.mp4', {
      provider,
      store: bob.big,
      download: (file) => (saved = file),
    });
    expect(result).toBe('downloaded');
    expect(Buffer.from(await saved!.arrayBuffer()).equals(Buffer.from(plain))).toBe(true);
  }, 60_000);

  it('refuses to save a big file whose stored bytes were changed', async () => {
    const { alice, bob, message } = setup();
    const plain = plaintextOf(2 * MB);
    const { info, chunkHashes } = await encrypted(plain, 'disk.img');
    const record = message(info);
    await alice.direct.share({
      message: record,
      info,
      role: 'file',
      chunkHashes,
      allowed: [{ userId: 'bob', deviceId: 'bob-web' }],
      file: new File([plain as Uint8Array<ArrayBuffer>], 'disk.img'),
    });
    await bob.direct.download(record, info, 'file');
    const segment = bob.big.files.get(info.attachmentId)![0]!;
    segment[1_000] = (segment[1_000] ?? 0) ^ 0xff;
    let saved = false;
    await expect(
      saveBigFile(info.attachmentId, attachmentDecryptInput(info), 'disk.img', {
        provider,
        store: bob.big,
        download: () => (saved = true),
      }),
    ).rejects.toThrow();
    expect(saved).toBe(false);
  });

  it('pauses with the bytes kept, and resumes from them', async () => {
    const { alice, bob, message } = setup();
    const plain = plaintextOf(8 * MB);
    const { info, chunkHashes } = await encrypted(plain, 'big.zip');
    const record = message(info);
    await alice.direct.share({
      message: record,
      info,
      role: 'file',
      chunkHashes,
      allowed: [{ userId: 'bob', deviceId: 'bob-web' }],
      file: new File([plain as Uint8Array<ArrayBuffer>], 'big.zip'),
    });
    const first = bob.direct.download(record, info, 'file');
    first.catch(() => undefined);
    await until(() => (bobFor(bob, info.attachmentId)?.bytes ?? 0) > 2 * MB);
    await bob.direct.pause(info.attachmentId);
    await expect(first).rejects.toThrow();
    const paused = bobFor(bob, info.attachmentId)!;
    expect(paused.state).toBe('paused');
    expect(paused.bytes).toBeGreaterThan(MB);
    await bob.direct.download(record, info, 'file');
    expect(bobFor(bob, info.attachmentId)?.state).toBe('done');
  }, 30_000);

  it('waits for an offline sender and starts again when asked', async () => {
    const { alice, bob, hub, message } = setup();
    const plain = plaintextOf(300_000);
    const { info, ciphertext, chunkHashes } = await encrypted(plain, 'a.txt');
    const writer = await alice.cache.writer(info.attachmentId, info.ciphertextSize, false);
    await writer.append(ciphertext);
    await writer.complete();
    const record = message(info);
    await alice.direct.share({
      message: record,
      info,
      role: 'file',
      chunkHashes,
      allowed: [{ userId: 'bob', deviceId: 'bob-web' }],
    });
    hub.setOnline('alice-web', false);
    await expect(bob.direct.download(record, info, 'file')).rejects.toThrow();
    expect(bobFor(bob, info.attachmentId)).toMatchObject({
      state: 'failed',
      failure: 'source_offline',
    });
    hub.setOnline('alice-web', true);
    await bob.direct.retryFailures(['source_offline'], 'alice');
    await until(() => bobFor(bob, info.attachmentId)?.state === 'done');
    expect((await cachedPlaintext(bob.cache, info)).equals(Buffer.from(plain))).toBe(true);
  });

  it('refuses pulls after Stop sharing and lets the original go', async () => {
    const { alice, bob, message } = setup();
    const plain = plaintextOf(2 * MB);
    const { info, chunkHashes } = await encrypted(plain, 'b.bin');
    const record = message(info);
    await alice.direct.share({
      message: record,
      info,
      role: 'file',
      chunkHashes,
      allowed: [{ userId: 'bob', deviceId: 'bob-web' }],
      file: new File([plain as Uint8Array<ArrayBuffer>], 'b.bin'),
    });
    await alice.direct.stopSharing(info.attachmentId);
    expect(alice.direct.snapshot().up[0]).toMatchObject({ stopped: true });
    await expect(bob.direct.download(record, info, 'file')).rejects.toThrow();
    expect(bobFor(bob, info.attachmentId)).toMatchObject({ state: 'failed', failure: 'stopped' });
  });

  it('cancels a download and deletes what it stored', async () => {
    const { alice, bob, message } = setup();
    const plain = plaintextOf(6 * MB);
    const { info, chunkHashes } = await encrypted(plain, 'c.bin');
    const record = message(info);
    await alice.direct.share({
      message: record,
      info,
      role: 'file',
      chunkHashes,
      allowed: [{ userId: 'bob', deviceId: 'bob-web' }],
      file: new File([plain as Uint8Array<ArrayBuffer>], 'c.bin'),
    });
    const run = bob.direct.download(record, info, 'file');
    run.catch(() => undefined);
    await until(() => (bobFor(bob, info.attachmentId)?.bytes ?? 0) > MB);
    await bob.direct.cancel(info.attachmentId);
    await expect(run).rejects.toThrow();
    expect(bobFor(bob, info.attachmentId)).toBeUndefined();
    expect(await bob.big.segments(info.attachmentId)).toEqual([]);
  }, 30_000);
});
