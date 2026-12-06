/**
 * Wi-Fi Direct sharing over a fake radio (Phase 52): the sender's offers carry the group and a
 * token per phone; several phones pull at once from one group with real STREAM ciphertext; a
 * failed join leaves nothing joined; the group closes when idle.
 */
import { beforeAll, describe, expect, it, vi } from 'vitest';

import { encryptStream } from '@pingdost/attachments';
import { createWasmCryptoProvider, type CryptoProvider } from '@pingdost/crypto';
import type { FrameSocket } from '@pingdost/file-transfer';
import { frameSocketPair, MemorySink, memorySource } from '@pingdost/file-transfer/testing';
import { uuidv7, type FileSignalData } from '@pingdost/protocol';

import {
  pullOverWifi,
  WIFI_GROUP_IDLE_MS,
  WIFI_OFFER_TTL_MS,
  WifiJoins,
  WifiShare,
  type WifiPort,
} from './wifi-share';

let crypto: CryptoProvider;
beforeAll(async () => {
  crypto = await createWasmCryptoProvider();
});

/** One sender phone's radio, reachable by any number of receiver phones. */
class FakeAir {
  group: { networkName: string; passphrase: string; port: number } | undefined;
  readonly #sockets = new Set<(socket: FrameSocket) => void>();
  createGroups = 0;
  closed = 0;
  failJoin = false;
  /** The next connection drops once the sender wrote this many bytes. */
  cutAfterBytes: number | undefined;

  sender(): WifiPort {
    return {
      createGroup: () => {
        this.createGroups++;
        this.group = {
          networkName: 'DIRECT-PD-abc123',
          passphrase: 'secretpassphrase',
          port: 4040,
        };
        return Promise.resolve(this.group);
      },
      closeGroup: () => {
        this.closed++;
        this.group = undefined;
        return Promise.resolve();
      },
      joinGroup: () => Promise.reject(new Error('unused')),
      leaveGroup: () => Promise.resolve(),
      connect: () => Promise.reject(new Error('unused')),
      onSocket: (listener) => {
        this.#sockets.add(listener);
        return () => this.#sockets.delete(listener);
      },
    };
  }

  receiver(log: string[]): WifiPort {
    return {
      createGroup: () => Promise.reject(new Error('unused')),
      closeGroup: () => Promise.resolve(),
      joinGroup: (name, passphrase) => {
        log.push(`join ${name}`);
        if (this.failJoin) {
          return Promise.reject(Object.assign(new Error('no group'), { code: 'ERR_JOIN' }));
        }
        const ok = name === this.group?.networkName && passphrase === this.group.passphrase;
        return ok ? Promise.resolve('192.168.49.1') : Promise.reject(new Error('wrong group'));
      },
      leaveGroup: () => {
        log.push('leave');
        return Promise.resolve();
      },
      connect: (host, port) => {
        if (host !== '192.168.49.1' || port !== this.group?.port) {
          return Promise.reject(new Error('refused'));
        }
        const [mine, theirs] = frameSocketPair();
        theirs.cutAfterBytes = this.cutAfterBytes;
        this.cutAfterBytes = undefined;
        for (const listener of this.#sockets) listener(theirs);
        return Promise.resolve(mine);
      },
      onSocket: () => () => undefined,
    };
  }
}

async function encrypt(size: number) {
  const plaintext = Uint8Array.from({ length: size }, (_, i) => (i * 31) & 255);
  async function* one() {
    await Promise.resolve();
    yield plaintext;
  }
  const stream = encryptStream(crypto, one());
  const parts: Uint8Array[] = [];
  for (;;) {
    const next = await stream.next();
    if (next.done) {
      return {
        encrypted: next.value,
        ciphertext: Uint8Array.from(Buffer.concat(parts)),
        hashes: Uint8Array.from(Buffer.concat(next.value.chunkHashes)),
      };
    }
    parts.push(next.value);
  }
}

const bob = { userId: 'bob', deviceId: uuidv7() };
const carol = { userId: 'carol', deviceId: uuidv7() };

function setup(file: Awaited<ReturnType<typeof encrypt>>, now = () => Date.now(), slow = false) {
  const air = new FakeAir();
  const sent: { userId: string; deviceId: string; signal: FileSignalData }[] = [];
  const share = new WifiShare({
    port: air.sender(),
    selfDeviceId: uuidv7(),
    send: (userId, deviceId, signal) => {
      sent.push({ userId, deviceId, signal });
      return Promise.resolve({ ok: true });
    },
    source: () => {
      const source = memorySource(file.ciphertext, file.hashes);
      if (!slow) return Promise.resolve(source);
      // Each chunk takes a moment, as reading and encrypting a real file does.
      return Promise.resolve({
        ...source,
        readChunk: async (index: number) => {
          await new Promise((resolve) => setTimeout(resolve, 1));
          return source.readChunk(index);
        },
      });
    },
    now,
  });
  return { air, sent, share };
}

function fetchOptions(file: Awaited<ReturnType<typeof encrypt>>, attachmentId: string) {
  const sink = new MemorySink({
    sha256: (d) => crypto.sha256(d),
    ciphertextSha256: file.encrypted.ciphertextSha256,
  });
  return {
    sink,
    options: {
      attachmentId,
      chunkCount: file.encrypted.chunkCount,
      ciphertextSize: file.encrypted.ciphertextSize,
      chunkHashListSha256: file.encrypted.chunkHashListSha256,
      sink,
      sha256: (d: Uint8Array) => crypto.sha256(d),
    },
  };
}

describe('Wi-Fi Direct sharing', () => {
  it('offers one group with a token per phone, and both phones pull at once', async () => {
    const file = await encrypt(900_000);
    const { air, sent, share } = setup(file);
    const attachmentId = uuidv7();
    const reached = await share.share({
      attachmentId,
      messageId: uuidv7(),
      conversationId: uuidv7(),
      to: [bob, carol],
    });
    expect(reached).toEqual([bob, carol]);
    expect(air.createGroups).toBe(1);
    expect(sent.map((s) => s.signal.type)).toEqual(['nearby_offer', 'nearby_offer']);
    const [toBob, toCarol] = sent.map((s) => s.signal);
    expect(toBob?.requesterDeviceId).toBe(bob.deviceId);
    expect(toBob?.nearby?.networkName).toBe('DIRECT-PD-abc123');
    expect(toBob?.nearby?.token).toHaveLength(32);
    expect(
      Buffer.from(toBob?.nearby?.token ?? []).equals(Buffer.from(toCarol?.nearby?.token ?? [])),
    ).toBe(false);

    const pulls = sent.map(async ({ signal }) => {
      const log: string[] = [];
      const port = air.receiver(log);
      const { sink, options } = fetchOptions(file, attachmentId);
      await pullOverWifi(port, new WifiJoins(port), signal.nearby!, options);
      expect(log).toEqual(['join DIRECT-PD-abc123', 'leave']);
      return sink;
    });
    for (const sink of await Promise.all(pulls)) {
      expect(Buffer.from(sink.bytes()).equals(Buffer.from(file.ciphertext))).toBe(true);
    }
    // A token is spent once used: a second pull with Bob's is refused.
    const port = air.receiver([]);
    await expect(
      pullOverWifi(
        port,
        new WifiJoins(port),
        toBob!.nearby!,
        fetchOptions(file, attachmentId).options,
      ),
    ).rejects.toMatchObject({ reason: 'not_allowed' });
    await share.close();
  });

  it('shares one join between pulls from the same group and leaves after the last', async () => {
    const log: string[] = [];
    const air = new FakeAir();
    await air.sender().createGroup();
    const joins = new WifiJoins(air.receiver(log));
    const name = air.group!.networkName;
    await Promise.all([joins.join(name, 'secretpassphrase'), joins.join(name, 'secretpassphrase')]);
    await expect(joins.join('DIRECT-PD-zzzzzz', 'other-passphrase')).rejects.toMatchObject({
      code: 'ERR_BUSY',
    });
    await joins.release(name);
    expect(log).toEqual([`join ${name}`]);
    await joins.release(name);
    expect(log).toEqual([`join ${name}`, 'leave']);
  });

  it('a failed join rejects and leaves nothing joined', async () => {
    const log: string[] = [];
    const air = new FakeAir();
    await air.sender().createGroup();
    air.failJoin = true;
    const port = air.receiver(log);
    const joins = new WifiJoins(port);
    await expect(
      pullOverWifi(port, joins, { ...air.group!, token: new Uint8Array(32) }, {} as never),
    ).rejects.toMatchObject({ code: 'ERR_JOIN' });
    air.failJoin = false;
    await expect(joins.join(air.group!.networkName, air.group!.passphrase)).resolves.toBe(
      '192.168.49.1',
    );
  });

  it('closes the group once idle with no live offer, and keeps it while an offer is live', async () => {
    const file = await encrypt(10_000);
    let clock = 1_000_000;
    const { air, share } = setup(file, () => clock);
    await share.share({
      attachmentId: uuidv7(),
      messageId: uuidv7(),
      conversationId: uuidv7(),
      to: [bob],
    });
    clock += WIFI_GROUP_IDLE_MS * 2;
    await share.checkIdle();
    expect(air.closed).toBe(0); // Bob's offer is still live
    clock += WIFI_OFFER_TTL_MS;
    await share.checkIdle();
    expect(air.closed).toBe(1);
    expect(share.open).toBe(false);
  });

  it('offers a phone that asks again the same working token, and a new one once it is spent', async () => {
    const file = await encrypt(300_000);
    const { air, sent, share } = setup(file);
    const attachmentId = uuidv7();
    const input = { attachmentId, messageId: uuidv7(), conversationId: uuidv7(), to: [bob] };
    await share.share(input);
    await share.share(input);
    const [first, second] = sent.map((s) => s.signal.nearby!.token);
    expect(Buffer.from(first!).equals(Buffer.from(second!))).toBe(true);
    // Either copy of the offer works.
    const port = air.receiver([]);
    const { sink, options } = fetchOptions(file, attachmentId);
    await pullOverWifi(port, new WifiJoins(port), sent[0]!.signal.nearby!, options);
    expect(Buffer.from(sink.bytes()).equals(Buffer.from(file.ciphertext))).toBe(true);
    // Spent (once the sender has read `done`): asking again brings a fresh token.
    await vi.waitFor(() => expect(share.offering(attachmentId, bob.deviceId)).toBe(false));
    await share.share(input);
    expect(Buffer.from(sent[2]!.signal.nearby!.token).equals(Buffer.from(first!))).toBe(false);
    await share.close();
  });

  it('keeps a cut pull resumable for the TTL after its last step, past the first TTL', async () => {
    // Found on two phones: a 1 GB pull outlived the 10-minute token, was cut near its end, and
    // the group closed a minute later, so Retry had nothing to join.
    const file = await encrypt(2_000_000);
    let clock = 1_000_000;
    const { air, sent, share } = setup(file, () => clock, true);
    const attachmentId = uuidv7();
    await share.share({ attachmentId, messageId: uuidv7(), conversationId: uuidv7(), to: [bob] });
    const offer = sent[0]!.signal.nearby!;
    clock += WIFI_OFFER_TTL_MS - 60_000;
    air.cutAfterBytes = 900_000;
    const port = air.receiver([]);
    const { sink, options } = fetchOptions(file, attachmentId);
    await expect(pullOverWifi(port, new WifiJoins(port), offer, options)).rejects.toMatchObject({
      code: 'lost',
    });
    // Past the first TTL, and idle for longer than a minute: the group stays for the Retry.
    clock += 5 * 60_000;
    await share.checkIdle();
    expect(air.closed).toBe(0);
    await pullOverWifi(port, new WifiJoins(port), offer, options);
    expect(Buffer.from(sink.bytes()).equals(Buffer.from(file.ciphertext))).toBe(true);
    await share.close();
  });
});
