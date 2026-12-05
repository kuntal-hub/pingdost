/**
 * `DirectTransfers` between devices on the fake signaling hub and fake WebRTC network
 * (ADR 0056): pulls, refusals, BUSY, resume after a drop, the relay rule, `no_route` and Retry,
 * an offline source, and cancel.
 */
import { afterEach, beforeAll, describe, expect, it } from 'vitest';

import { CIPHERTEXT_CHUNK_SIZE } from '@pingdost/attachments';
import { createWasmCryptoProvider, type CryptoProvider } from '@pingdost/crypto';
import { uuidv7 } from '@pingdost/protocol';

import { concatBytes } from './bytes';
import { DirectTransfers, type Offer, type TransferProgress } from './manager';
import { DIRECT_ONLY_BYTES } from './route';
import {
  FakeDirectNetwork,
  FakeFileSignalingHub,
  MemoryOfferStore,
  MemorySink,
  memorySource,
} from './testing';

let crypto: CryptoProvider;
beforeAll(async () => {
  crypto = await createWasmCryptoProvider();
});

const sha256 = (data: Uint8Array) => crypto.sha256(data);

/** A stand-in ciphertext with its real hash list (the protocol only checks hashes). */
function fakeFile(ciphertextSize: number) {
  const ciphertext = new Uint8Array(ciphertextSize);
  for (let i = 0; i < ciphertextSize; i += 97) ciphertext[i] = (i * 7 + 3) & 255;
  const hashes: Uint8Array[] = [];
  for (let offset = 0; offset < ciphertextSize; offset += CIPHERTEXT_CHUNK_SIZE) {
    hashes.push(sha256(ciphertext.subarray(offset, offset + CIPHERTEXT_CHUNK_SIZE)));
  }
  const list = concatBytes(hashes);
  return {
    ciphertext,
    hashes: list,
    chunkCount: hashes.length,
    chunkHashListSha256: sha256(list),
    ciphertextSha256: sha256(ciphertext),
  };
}

const ALICE = { userId: 'alice', deviceId: uuidv7() };
const BOB = { userId: 'bob', deviceId: uuidv7() };
const CAROL = { userId: 'carol', deviceId: uuidv7() };

const disposers: (() => void)[] = [];
afterEach(() => {
  for (const dispose of disposers.splice(0)) dispose();
});

function setup(
  options: { maxUploads?: number; connectTimeoutMs?: number; aliceRelayOnly?: boolean } = {},
) {
  const hub = new FakeFileSignalingHub();
  const network = new FakeDirectNetwork();
  const offers = new MemoryOfferStore();
  const make = (self: { userId: string; deviceId: string }, store = new MemoryOfferStore()) => {
    const transfers = new DirectTransfers({
      self,
      signaling: hub.device(self.userId, self.deviceId),
      platform: network.platform(self.userId),
      offers: store,
      sha256,
      connectTimeoutMs: options.connectTimeoutMs ?? 5_000,
      resumeDelaysMs: [10, 20, 30],
      busyRetryMs: 20,
      relayOnly: () => self === ALICE && options.aliceRelayOnly === true,
      ...(options.maxUploads ? { maxUploads: options.maxUploads } : {}),
    });
    disposers.push(() => transfers.dispose());
    return transfers;
  };
  const alice = make(ALICE, offers);
  const bob = make(BOB);
  const carol = make(CAROL);
  return { hub, network, offers, alice, bob, carol };
}

function offer(
  offers: MemoryOfferStore,
  file: ReturnType<typeof fakeFile>,
  overrides: Partial<Offer> = {},
): Offer {
  const value: Offer = {
    attachmentId: uuidv7(),
    messageId: uuidv7(),
    conversationId: uuidv7(),
    plaintextSize: file.ciphertext.length,
    allowedDeviceIds: [BOB.deviceId, CAROL.deviceId],
    doneDeviceIds: [],
    expiresAt: Date.now() + 60_000,
    stopped: false,
    ...overrides,
  };
  offers.add(value, () => memorySource(file.ciphertext, file.hashes));
  return value;
}

/** A sink that stores three chunks, then waits for `release()` before the fourth. */
function stalledSink(file: ReturnType<typeof fakeFile>) {
  let release: () => void = () => undefined;
  const gate = new Promise<void>((resolve) => {
    release = resolve;
  });
  const sink = Object.assign(new MemorySink({ sha256, ciphertextSha256: file.ciphertextSha256 }), {
    release: () => release(),
  });
  const write = sink.write.bind(sink);
  sink.write = async (index, data) => {
    if (index === 3) await gate;
    return write(index, data);
  };
  return sink;
}

function pull(
  transfers: DirectTransfers,
  value: Offer,
  file: ReturnType<typeof fakeFile>,
  sink = new MemorySink({ sha256, ciphertextSha256: file.ciphertextSha256 }),
  relayOnly = false,
) {
  const handle = transfers.download({
    peerUserId: ALICE.userId,
    messageId: value.messageId,
    conversationId: value.conversationId,
    attachmentId: value.attachmentId,
    sourceDeviceId: ALICE.deviceId,
    plaintextSize: value.plaintextSize,
    ciphertextSize: file.ciphertext.length,
    chunkCount: file.chunkCount,
    chunkHashListSha256: file.chunkHashListSha256,
    sink,
    relayOnly,
  });
  return { handle, sink };
}

describe('DirectTransfers', () => {
  it('pulls a file straight from the source and marks the device done', async () => {
    const { alice, bob, offers } = setup();
    const file = fakeFile(5 * CIPHERTEXT_CHUNK_SIZE + 77);
    const value = offer(offers, file);
    const down: TransferProgress[] = [];
    const up: TransferProgress[] = [];
    bob.onProgress((p) => down.push(p));
    alice.onProgress((p) => up.push(p));

    const { handle, sink } = pull(bob, value, file);
    await handle.result;
    expect(Buffer.from(sink.bytes()).equals(Buffer.from(file.ciphertext))).toBe(true);
    expect(offers.offers.get(value.attachmentId)?.doneDeviceIds).toEqual([BOB.deviceId]);
    expect(down.at(-1)).toMatchObject({ state: 'done', bytes: file.ciphertext.length });
    expect(down.some((p) => p.state === 'transferring' && p.route === 'direct')).toBe(true);
    await expect.poll(() => up.at(-1)?.state).toBe('done');
    expect(alice.activeUploads).toBe(0);
  });

  it('refuses unknown, stopped, expired and not-allowed pulls', async () => {
    const { bob, offers } = setup();
    const file = fakeFile(1_000);

    const missing = { ...offer(new MemoryOfferStore(), file) };
    await expect(pull(bob, missing, file).handle.result).rejects.toMatchObject({
      code: 'refused',
      reason: 'not_found',
    });

    const stopped = offer(offers, file, { stopped: true });
    await expect(pull(bob, stopped, file).handle.result).rejects.toMatchObject({
      reason: 'stopped',
    });

    const expired = offer(offers, file, { expiresAt: Date.now() - 1 });
    await expect(pull(bob, expired, file).handle.result).rejects.toMatchObject({
      reason: 'stopped',
    });

    const notBob = offer(offers, file, { allowedDeviceIds: [CAROL.deviceId] });
    await expect(pull(bob, notBob, file).handle.result).rejects.toMatchObject({
      reason: 'not_allowed',
    });
  });

  it('answers BUSY past the upload cap; the waiting pull finishes after the first', async () => {
    const { bob, carol, offers, hub } = setup({ maxUploads: 1 });
    const file = fakeFile(8 * CIPHERTEXT_CHUNK_SIZE);
    const value = offer(offers, file);
    // Bob's pull holds the only slot: his sink stalls after the first chunk until Carol was refused.
    let release: () => void = () => undefined;
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    const bobSink = new MemorySink({ sha256, ciphertextSha256: file.ciphertextSha256 });
    const write = bobSink.write.bind(bobSink);
    bobSink.write = async (index, data) => {
      if (index === 1) await gate;
      return write(index, data);
    };
    const first = pull(bob, value, file, bobSink);
    await expect.poll(async () => bobSink.have()).toBe(1);
    const second = pull(carol, value, file);
    const busy = () =>
      hub.sent.some((s) => s.signal.type === 'refuse' && s.signal.reason === 'busy');
    await expect.poll(busy).toBe(true);
    release();
    await Promise.all([first.handle.result, second.handle.result]);
    expect(offers.offers.get(value.attachmentId)?.doneDeviceIds.sort()).toEqual(
      [BOB.deviceId, CAROL.deviceId].sort(),
    );
  });

  it('resumes after a dropped connection from the first missing chunk', async () => {
    const { bob, offers, network, hub } = setup();
    const file = fakeFile(20 * CIPHERTEXT_CHUNK_SIZE);
    const value = offer(offers, file);
    network.cutAfterBytes = 7 * CIPHERTEXT_CHUNK_SIZE;
    const { handle, sink } = pull(bob, value, file);
    await handle.result;
    expect(hub.count('request')).toBe(2);
    expect(Buffer.from(sink.bytes()).equals(Buffer.from(file.ciphertext))).toBe(true);
  });

  it('uses the relay only for files under 100 MB', async () => {
    const { bob, offers, network, hub } = setup({ connectTimeoutMs: 1_000 });
    network.directBlocked = true;
    const file = fakeFile(3 * CIPHERTEXT_CHUNK_SIZE);

    const small = offer(offers, file);
    const down: TransferProgress[] = [];
    bob.onProgress((p) => down.push(p));
    await pull(bob, small, file).handle.result;
    expect(down.some((p) => p.state === 'transferring' && p.route === 'relay')).toBe(true);

    // The same bytes, but as a file of 100 MB or more: neither side offers TURN, so no path.
    const big = offer(offers, file, { plaintextSize: DIRECT_ONLY_BYTES });
    await expect(pull(bob, big, file).handle.result).rejects.toMatchObject({ code: 'no_route' });
    const requests = hub.sent.filter((s) => s.signal.type === 'request');
    expect(requests).toHaveLength(2);

    // Force relay can't apply to a big file at all.
    await expect(pull(bob, big, file, undefined, true).handle.result).rejects.toMatchObject({
      code: 'no_route',
    });

    // Retry once a direct path exists: the user's Retry is simply a new download.
    network.directBlocked = false;
    const retry = pull(bob, big, file);
    await retry.handle.result;
    expect(retry.sink.finished).toBe(true);
  });

  it('keeps Force relay on the serving side: relayed when small, refused when big', async () => {
    const { bob, offers } = setup({ aliceRelayOnly: true });
    const file = fakeFile(2 * CIPHERTEXT_CHUNK_SIZE);
    const down: TransferProgress[] = [];
    bob.onProgress((p) => down.push(p));
    await pull(bob, offer(offers, file), file).handle.result;
    expect(down.some((p) => p.state === 'transferring' && p.route === 'relay')).toBe(true);

    const big = offer(offers, file, { plaintextSize: DIRECT_ONLY_BYTES });
    await expect(pull(bob, big, file).handle.result).rejects.toMatchObject({
      code: 'refused',
      reason: 'too_big_for_relay',
    });
  });

  it('fails as source_offline when the source device is not online', async () => {
    const { bob, offers, hub } = setup();
    const file = fakeFile(100);
    const value = offer(offers, file);
    hub.setOnline(ALICE.deviceId, false);
    await expect(pull(bob, value, file).handle.result).rejects.toMatchObject({
      code: 'source_offline',
    });
  });

  it('cancels a running pull and tells the source', async () => {
    const { alice, bob, offers, hub } = setup();
    const file = fakeFile(20 * CIPHERTEXT_CHUNK_SIZE);
    const value = offer(offers, file);
    const sink = stalledSink(file);
    const { handle } = pull(bob, value, file, sink);
    await expect.poll(async () => sink.have()).toBe(3);
    handle.cancel();
    // The write in progress finishes (as a disk write would); the pull stops after it.
    sink.release();
    await expect(handle.result).rejects.toMatchObject({ code: 'cancelled' });
    await expect.poll(() => alice.activeUploads).toBe(0);
    expect(hub.count('close')).toBe(1);
    expect(offers.offers.get(value.attachmentId)?.doneDeviceIds).toEqual([]);
  });

  it('stops serving when the sender stops sharing mid-file', async () => {
    const { alice, bob, offers } = setup();
    // Big enough that the source is still sending when the sender stops (sent bytes stay sent).
    const file = fakeFile(300 * CIPHERTEXT_CHUNK_SIZE);
    const value = offer(offers, file);
    const sink = stalledSink(file);
    const { handle } = pull(bob, value, file, sink);
    await expect.poll(async () => sink.have()).toBe(3);
    offers.offers.get(value.attachmentId)!.stopped = true;
    alice.stopServing(value.attachmentId);
    sink.release();
    await expect(handle.result).rejects.toMatchObject({ code: 'refused', reason: 'stopped' });
  });
});
