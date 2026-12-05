/**
 * Direct files through a listening test server (Phase 49, ADR 0056): sim clients with real
 * E2EE pull files straight from the sending device over werift data channels. The server only
 * relays the ciphertext signaling: no staged copy, no attachment record, no SDP in any frame.
 * - one to one; 150 MB with `PINGDOST_SLOW=1` (prints `DIRECT_SPIKE {...}`);
 * - a group of three where one member is outside the sender's circle;
 * - the relay rule: a file of 100 MB or more never gets TURN (Force relay fails at once), a
 *   small one goes through coturn when it is up (`docker compose --profile calls up -d --wait`);
 * - Stop sharing, and a source that went offline.
 */
import { execFile } from 'node:child_process';
import type { AddressInfo } from 'node:net';
import { promisify } from 'node:util';

import type { CommandStartedEvent } from 'mongodb';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import type { CryptoProvider } from '@pingdost/crypto';
import type { MessageRecord } from '@pingdost/message-engine';
import {
  capturingSocket,
  containsMarker,
  SimClient,
  simDirect,
  type SimClientOptions,
  type SimDirect,
  type SimDirectOptions,
} from '@pingdost/sim-client';

import { cryptoProvider } from './devices';
import { freePort, MAILPIT_URL, startTestServer, type TestServer } from './helpers';

const run = promisify(execFile);
const DEV_TURN_SECRET = 'pingdost-dev-only-turn-shared-secret-0123456789';
const MARKERS = ['v=0', 'a=candidate', 'a=fingerprint', 'a=ice-ufrag', 'candidate:', 'typ host'];
const MONGO_WRITES = new Set(['insert', 'update', 'delete', 'findAndModify', 'bulkWrite']);
const FILE_MARKER = 'PINGDOST-DIRECT-PLAINTEXT';

let server: TestServer;
let crypto: CryptoProvider;
let port: number;
let coturnUp = false;
const frames: Uint8Array[] = [];
const clients: SimClient[] = [];
const directs: SimDirect[] = [];
const mongoWrites: string[] = [];

beforeAll(async () => {
  crypto = await cryptoProvider();
  port = await freePort();
  server = await startTestServer({
    env: {
      PUBLIC_API_URL: `http://127.0.0.1:${port}`,
      STUN_URLS: 'stun:127.0.0.1:3478',
      TURN_URLS: 'turn:127.0.0.1:3478?transport=udp',
      TURN_SHARED_SECRET: DEV_TURN_SECRET,
    },
    throttles: { keyClaims: { limit: 10_000, windowMs: 3_600_000 } },
    monitorMongo: true,
  });
  await server.app.listen({ host: '127.0.0.1', port });
  port = (server.app.server.address() as AddressInfo).port;
  server.mongo.client.on('commandStarted', (event: CommandStartedEvent) => {
    if (!MONGO_WRITES.has(event.commandName)) return;
    mongoWrites.push(String((event.command as Record<string, unknown>)[event.commandName]));
  });
  try {
    const { stdout } = await run('docker', [
      'inspect',
      '-f',
      '{{.State.Health.Status}}',
      'pingdost-coturn-1',
    ]);
    coturnUp = stdout.trim() === 'healthy';
  } catch {
    coturnUp = false;
  }
});

afterAll(async () => {
  for (const direct of directs) direct.dispose();
  for (const client of clients) await client.stop().catch(() => undefined);
  await server.close();
});

function options(): SimClientOptions {
  return {
    endpoints: {
      api: `http://127.0.0.1:${port}`,
      ws: `ws://127.0.0.1:${port}/v1/ws`,
      mailpit: MAILPIT_URL,
    },
    crypto,
    createSocket: capturingSocket(frames),
    settings: { directoryMaxAgeMs: 0, receiptDelayMs: 50, retry: { baseMs: 200, maxMs: 1_000 } },
  };
}

async function sim(linkTo: SimClient[] = []): Promise<SimClient> {
  const client = await SimClient.register(options());
  for (const other of linkTo) await client.linkWith(other);
  clients.push(client);
  await client.start();
  return client;
}

function direct(client: SimClient, extra: SimDirectOptions = {}): SimDirect {
  const d = simDirect(client, crypto, { log: () => undefined, connectTimeoutMs: 10_000, ...extra });
  directs.push(d);
  return d;
}

async function until(condition: () => boolean | Promise<boolean>, what: string, ms = 30_000) {
  const deadline = Date.now() + ms;
  while (!(await condition())) {
    if (Date.now() > deadline) throw new Error(`timed out waiting for ${what}`);
    await new Promise((resolve) => setTimeout(resolve, 25));
  }
}

async function arrived(client: SimClient, messageId: string): Promise<MessageRecord> {
  let message: MessageRecord | undefined;
  await until(async () => {
    message = await client.engine.getMessage(messageId);
    return message?.kind === 'attachment';
  }, 'the file message');
  return message!;
}

function file(size: number): Buffer {
  const bytes = Buffer.alloc(size);
  const marker = Buffer.from(FILE_MARKER);
  for (let i = 0; i + marker.length <= size; i += 1_000) marker.copy(bytes, i);
  return bytes;
}

describe('Direct files through the server (Phase 49)', () => {
  it('pulls a file one to one: ciphertext signaling only, nothing staged', async () => {
    const alice = await sim();
    const bob = await sim([alice]);
    const [da, db] = [direct(alice), direct(bob)];
    const { conversationId } = await alice.engine.openDirectConversation(bob.userId);
    const bytes = file(2_500_000);
    const before = frames.length;
    const writesBefore = mongoWrites.length;
    const sent = await da.sendFile(conversationId, bytes, { fileName: 'notes.bin' });
    const message = await arrived(bob, sent.messageId);
    expect(message.attachment?.sourceDeviceId).toBe(alice.deviceId);

    const plain = await db.fetch(message);
    expect(Buffer.from(plain).equals(bytes)).toBe(true);
    expect(da.doneDevices(sent.attachment!.attachmentId)).toEqual([bob.deviceId]);

    for (const frame of frames.slice(before)) {
      for (const marker of [...MARKERS, FILE_MARKER]) {
        expect(containsMarker(frame, marker), marker).toBe(false);
      }
    }
    // No staged copy: no attachment record was written.
    expect(mongoWrites.slice(writesBefore).filter((c) => c.startsWith('attachment'))).toEqual([]);
  }, 60_000);

  // The whole 150 MB pull is slow (werift on both ends): `$env:PINGDOST_SLOW='1'` runs it.
  it('never relays a file of 100 MB or more; with PINGDOST_SLOW, moves 150 MB direct', async () => {
    const alice = await sim();
    const bob = await sim([alice]);
    const [da, db] = [direct(alice), direct(bob)];
    const { conversationId } = await alice.engine.openDirectConversation(bob.userId);
    // Without PINGDOST_SLOW a small file stands in: the relay rule reads only the declared size.
    const size = process.env.PINGDOST_SLOW ? 150_000_000 : 300_000;
    const bytes = file(size);
    const sent = await da.sendFile(conversationId, bytes);
    const message = await arrived(bob, sent.messageId);
    const big: MessageRecord = {
      ...message,
      attachment: { ...message.attachment!, plaintextSize: Math.max(size, 105_000_000) },
    };

    // Force relay: a file of 100 MB or more never gets TURN, so the pull fails at once.
    const relayed = direct(bob, { relayOnly: true });
    await expect(relayed.fetch(big)).rejects.toMatchObject({ code: 'no_route' });
    if (!process.env.PINGDOST_SLOW) return;

    const startedAt = Date.now();
    const plain = await db.fetch(message);
    const seconds = (Date.now() - startedAt) / 1_000;
    expect(Buffer.from(plain).equals(bytes)).toBe(true);
    console.log(
      `DIRECT_SPIKE ${JSON.stringify({ bytes: size, seconds, mibPerSecond: +(size / 1_048_576 / seconds).toFixed(1) })}`,
    );
  }, 600_000);

  it('serves every member of a group: one outside the sender’s circle, one offline at first', async () => {
    const alice = await sim();
    const bob = await sim([alice]);
    // Carol knows Alice but not Bob.
    const carol = await sim([alice]);
    const [da, db] = [direct(alice), direct(bob)];
    const { conversationId: groupId } = await alice.engine.createGroup({
      name: 'Files',
      memberUserIds: [bob.userId, carol.userId],
    });
    await until(async () => (await bob.engine.listConversations()).length > 0, 'the group at Bob');
    await until(
      async () => (await carol.engine.listConversations()).length > 0,
      'the group at Carol',
    );

    // Carol is offline when Bob sends; she pulls once she is back (an app restart).
    await carol.stop();
    const bytes = file(1_200_000);
    const sent = await db.sendFile(groupId, bytes);
    const fromAlice = await da.fetch(await arrived(alice, sent.messageId));
    await carol.restart();
    const dc = direct(carol);
    const fromCarol = await dc.fetch(await arrived(carol, sent.messageId));
    expect(Buffer.from(fromAlice).equals(bytes)).toBe(true);
    expect(Buffer.from(fromCarol).equals(bytes)).toBe(true);
    expect(db.doneDevices(sent.attachment!.attachmentId).sort()).toEqual(
      [alice.deviceId, carol.deviceId].sort(),
    );
  }, 120_000);

  it('relays a small file through TURN when Force relay is on', async (context) => {
    if (!coturnUp) context.skip(); // `docker compose --profile calls up -d --wait`
    const alice = await sim();
    const bob = await sim([alice]);
    // Both ends relay, as Force relay on both phones would: coturn refuses to relay to private
    // (LAN) addresses, so one relaying end alone has no path here.
    const da = direct(alice, { relayOnly: true });
    const db = direct(bob, { relayOnly: true });
    const { conversationId } = await alice.engine.openDirectConversation(bob.userId);
    const bytes = file(800_000);
    const sent = await da.sendFile(conversationId, bytes);
    const routes = new Set<string | undefined>();
    db.transfers.onProgress((p) => routes.add(p.route));
    const plain = await db.fetch(await arrived(bob, sent.messageId));
    expect(Buffer.from(plain).equals(bytes)).toBe(true);
    expect(routes.has('relay')).toBe(true);
  }, 60_000);

  it('refuses after Stop sharing, and fails as source_offline once the sender is gone', async () => {
    const alice = await sim();
    const bob = await sim([alice]);
    const [da, db] = [direct(alice), direct(bob)];
    const { conversationId } = await alice.engine.openDirectConversation(bob.userId);

    const stopped = await da.sendFile(conversationId, file(300_000));
    da.stop(stopped.attachment!.attachmentId);
    await expect(db.fetch(await arrived(bob, stopped.messageId))).rejects.toMatchObject({
      code: 'refused',
      reason: 'stopped',
    });

    const later = await da.sendFile(conversationId, file(300_000));
    const message = await arrived(bob, later.messageId);
    await alice.stop();
    await expect(db.fetch(message)).rejects.toMatchObject({ code: 'source_offline' });
  }, 60_000);
});
