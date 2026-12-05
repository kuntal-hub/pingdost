/**
 * Messages written with no connection leave as soon as one appears: the Internet back, or a
 * contact in Bluetooth range. Production-like backoff (the first retry about 10 s away), so a
 * message that only goes out when its backoff runs out fails these tests.
 */
import { afterEach, beforeAll, describe, expect, it } from 'vitest';

import { createWasmCryptoProvider, type CryptoProvider } from '@pingdost/crypto';
import { MemoryMeshPersistence } from '@pingdost/mesh-protocol';
import type { TransportPacket } from '@pingdost/protocol';
import { NearbyPeerTransport, TransportRouter, type SendResult } from '@pingdost/transport';
import { connectFakeLinks, FakeLinks } from '@pingdost/transport/testing';

import { createTestClient, eventually, FakeServer, type TestClient } from '../testing';
import { createNearbyIdentity } from './identity';

let crypto: CryptoProvider;
const running: { client: TestClient; nearby: NearbyPeerTransport }[] = [];

beforeAll(async () => {
  crypto = await createWasmCryptoProvider();
});

afterEach(async () => {
  for (const { client, nearby } of running.splice(0)) {
    nearby.dispose();
    await client.engine.stop();
  }
});

/** The first retry about 10 s away, then doubling: far beyond each test's wait. */
const SLOW_RETRY = { baseMs: 10_000, maxMs: 5 * 60_000, random: () => 0.999 };
/** How long a message may take to leave once a route is there. */
const PROMPT_MS = 2_000;

/** Holds transport results back (`hold`) or makes sends time out (`dead`), as a test says. */
interface Faults {
  dead: boolean;
  hold: Promise<void> | undefined;
  held: number;
}

interface Phone {
  client: TestClient;
  nearby: NearbyPeerTransport;
  radio: FakeLinks;
  faults: Faults;
}

/** A phone like the app's: the Internet first, then nearby with the mesh (ADR 0024, 0025). */
async function phone(server: FakeServer): Promise<Phone> {
  const radio = new FakeLinks();
  const faults: Faults = { dead: false, hold: undefined, held: 0 };
  let nearby: NearbyPeerTransport | undefined;
  const client = await createTestClient(server, crypto, {
    settings: { retry: SLOW_RETRY },
    ...(process.env.ENGINE_LOG
      ? { log: (level, message, fields) => console.log(level, message, fields ?? '') }
      : {}),
    transport: ({ internet, userId, deviceId, account, store }) => {
      nearby = new NearbyPeerTransport({
        links: radio,
        identity: createNearbyIdentity({ self: { userId, deviceId }, crypto, account, store }),
        ackTimeoutMs: 300,
        handshakeTimeoutMs: 1_000,
        mesh: { persistence: new MemoryMeshPersistence(), relaying: false },
      });
      const router = new TransportRouter([internet, nearby]);
      return new Proxy(router, {
        get(target, property) {
          if (property === 'send') {
            return async (packet: TransportPacket): Promise<SendResult> => {
              if (faults.dead) return { ok: false, code: 'TIMEOUT', retryable: true };
              const result = await target.send(packet);
              if (faults.hold) {
                faults.held++;
                await faults.hold;
              }
              return result;
            };
          }
          const value: unknown = Reflect.get(target, property, target);
          return typeof value === 'function' ? (value as () => unknown).bind(target) : value;
        },
      });
    },
  });
  if (!nearby) throw new Error('no nearby transport');
  running.push({ client, nearby });
  return { client, nearby, radio, faults };
}

/** Online once; `knows` caches each other's verified directory (with its fallback key). */
async function online(phones: Phone[], knows = true) {
  for (const p of phones) {
    p.client.transport.connect();
    await p.client.engine.start();
  }
  if (!knows) return;
  for (const p of phones) {
    for (const other of phones) {
      if (other !== p) await p.client.engine.refreshDevices(other.client.userId);
    }
  }
}

/** No Internet (no socket, no REST); with `bluetooth`, nearby looks for peers. */
async function offline(server: FakeServer, p: Phone, bluetooth: boolean) {
  server.apiDown = true;
  p.client.transport.disconnect();
  if (bluetooth) await p.nearby.start();
}

function internetBack(server: FakeServer, p: Phone) {
  server.apiDown = false;
  p.client.transport.connect();
}

async function send(from: Phone, to: Phone, text: string) {
  const conversation = await from.client.engine.openDirectConversation(to.client.userId);
  return from.client.engine.sendText(conversation.conversationId, text);
}

const stateOf = async (p: Phone, messageId: string) =>
  (await p.client.engine.getMessage(messageId))?.state;
const received = (p: Phone, text: string) =>
  p.client.store.allMessages().some((m) => m.kind === 'text' && m.body === text);
const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

describe('queued while offline, sent once a route appears', () => {
  it('Bluetooth off and no Internet: goes when the Internet is back', async () => {
    const server = new FakeServer();
    const alice = await phone(server);
    const bob = await phone(server);
    await online([alice, bob]);
    await offline(server, alice, false);

    const message = await send(alice, bob, 'written offline');
    await sleep(300);
    expect(await stateOf(alice, message.messageId)).toBe('local_queued');

    internetBack(server, alice);
    await eventually(() => received(bob, 'written offline'), PROMPT_MS, 'bob gets it');
    await eventually(
      async () => (await stateOf(alice, message.messageId)) === 'delivered_to_recipient_device',
      PROMPT_MS,
    );
  });

  it('Bluetooth off and no Internet: goes when Bluetooth is on and the contact is in range', async () => {
    const server = new FakeServer();
    const alice = await phone(server);
    const bob = await phone(server);
    await online([alice, bob]);
    await offline(server, alice, false);
    await offline(server, bob, false);

    const message = await send(alice, bob, 'over bluetooth later');
    await sleep(300);
    expect(await stateOf(alice, message.messageId)).toBe('local_queued');

    await alice.nearby.start();
    await bob.nearby.start();
    connectFakeLinks(alice.radio, bob.radio);
    await eventually(() => received(bob, 'over bluetooth later'), 5_000, 'bob gets it nearby');
    await eventually(
      async () => (await stateOf(alice, message.messageId)) === 'delivered_to_recipient_device',
      5_000,
    );
  });

  it('nearby on with nobody in range: goes when the Internet is back', async () => {
    const server = new FakeServer();
    const alice = await phone(server);
    const bob = await phone(server);
    await online([alice, bob]);
    await offline(server, alice, true);

    const message = await send(alice, bob, 'nobody near');
    await sleep(300);
    expect(await stateOf(alice, message.messageId)).toBe('waiting_for_nearby_route');

    internetBack(server, alice);
    await eventually(() => received(bob, 'nobody near'), PROMPT_MS, 'bob gets it');
  });

  it('a first message to a contact whose devices were never fetched goes when the Internet is back', async () => {
    const server = new FakeServer();
    const alice = await phone(server);
    const bob = await phone(server);
    await online([alice, bob], false);
    // With nearby on the phone counts as connected, so the fan-out is tried and backs off.
    await offline(server, alice, true);

    const message = await send(alice, bob, 'hello stranger');
    await sleep(300);
    expect(await stateOf(alice, message.messageId)).toBe('local_queued');

    internetBack(server, alice);
    await eventually(() => received(bob, 'hello stranger'), PROMPT_MS, 'bob gets it');
  });

  it('a send that timed out on a dead connection goes as soon as the connection is back', async () => {
    const server = new FakeServer();
    const alice = await phone(server);
    const bob = await phone(server);
    await online([alice, bob]);
    // The socket still looks open, but nothing gets through: the send times out.
    alice.faults.dead = true;
    const message = await send(alice, bob, 'through a dead socket');
    await sleep(300);
    expect(await stateOf(alice, message.messageId)).toBe('local_queued');
    // The heartbeat notices, the socket closes; later the network is back.
    await offline(server, alice, false);
    alice.faults.dead = false;

    internetBack(server, alice);
    await eventually(() => received(bob, 'through a dead socket'), PROMPT_MS, 'bob gets it');
  });

  it('a message the mesh took while the Internet was coming back is not left waiting', async () => {
    const server = new FakeServer();
    const alice = await phone(server);
    const bob = await phone(server);
    await online([alice, bob]);
    await offline(server, alice, true);

    // The mesh takes the message, and its answer reaches the outbox only after the Internet is
    // back (the socket connected while the mesh was storing it).
    let release = () => undefined as void;
    alice.faults.hold = new Promise<void>((resolve) => (release = resolve));
    const message = await send(alice, bob, 'racing the socket');
    await eventually(() => alice.faults.held === 1, 3_000, 'the mesh took it');
    internetBack(server, alice);
    alice.faults.hold = undefined;
    release();

    await eventually(() => received(bob, 'racing the socket'), PROMPT_MS, 'bob gets it');
    await eventually(
      async () => (await stateOf(alice, message.messageId)) === 'delivered_to_recipient_device',
      PROMPT_MS,
    );
  });
});
