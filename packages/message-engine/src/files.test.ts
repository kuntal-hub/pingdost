/**
 * Direct file signaling over the ephemeral channel (ADR 0056) between engines on the fake
 * server, with real vodozemac: request and answer in a direct chat, device binding, the
 * conversation check, and group members outside the circle (files only, never calls).
 */
import { afterEach, beforeAll, describe, expect, it } from 'vitest';

import { buildManifest, encryptStream } from '@pingdost/attachments';
import { createWasmCryptoProvider, type CryptoProvider } from '@pingdost/crypto';
import {
  uuidv7,
  type CallSignalData,
  type FileSignalData,
  type IncomingCallSignal,
  type IncomingFileSignal,
} from '@pingdost/protocol';

import { MessageActionError } from './errors';
import { createTestClient, eventually, FakeServer, type TestClient } from './testing';

let crypto: CryptoProvider;
const running: TestClient[] = [];

beforeAll(async () => {
  crypto = await createWasmCryptoProvider();
});

afterEach(async () => {
  for (const client of running.splice(0)) await client.engine.stop();
});

async function client(
  server: FakeServer,
  options: Parameters<typeof createTestClient>[2] = {},
): Promise<TestClient> {
  const created = await createTestClient(server, crypto, { oneTimeKeys: 20, ...options });
  running.push(created);
  created.transport.connect();
  await created.engine.start();
  return created;
}

function signals(c: TestClient): IncomingFileSignal[] {
  const list: IncomingFileSignal[] = [];
  c.engine.onFileSignal((s) => list.push(s));
  return list;
}

function request(
  requester: TestClient,
  sourceDeviceId: string,
  conversationId: string,
): FileSignalData {
  return {
    transferId: uuidv7(),
    type: 'request',
    messageId: uuidv7(),
    conversationId,
    attachmentId: uuidv7(),
    requesterDeviceId: requester.deviceId,
    sourceDeviceId,
    sdp: 'v=0\r\n',
  };
}

/** A conversation both sides know: a text message from `from` to `to`. */
async function chat(from: TestClient, to: TestClient): Promise<string> {
  const { conversationId } = await from.engine.openDirectConversation(to.userId);
  await from.engine.sendText(conversationId, 'hi');
  await eventually(async () => (await to.engine.getConversation(conversationId)) !== undefined);
  return conversationId;
}

async function* once(data: Uint8Array): AsyncGenerator<Uint8Array> {
  await Promise.resolve();
  yield data;
}

async function encrypted(size: number) {
  const stream = encryptStream(crypto, once(new Uint8Array(size).fill(9)));
  for (;;) {
    const next = await stream.next();
    if (next.done) return next.value;
  }
}

describe('direct file signaling', () => {
  it('carries a pull request to the source and its answer back', async () => {
    const server = new FakeServer();
    const alice = await client(server);
    const bob = await client(server);
    const conversationId = await chat(alice, bob);
    const atAlice = signals(alice);
    const atBob = signals(bob);

    const pull = request(bob, alice.deviceId, conversationId);
    expect(await bob.engine.sendFileSignal(alice.userId, alice.deviceId, pull)).toMatchObject({
      ok: true,
    });
    await eventually(() => atAlice.length === 1);
    expect(atAlice[0]).toEqual({
      fromUserId: bob.userId,
      fromDeviceId: bob.deviceId,
      signal: pull,
    });

    const answer: FileSignalData = { ...pull, type: 'answer', sdp: 'v=0 answer\r\n' };
    expect(await alice.engine.sendFileSignal(bob.userId, bob.deviceId, answer)).toMatchObject({
      ok: true,
    });
    await eventually(() => atBob.length === 1);
    expect(atBob[0]!.signal).toEqual(answer);
  });

  it('refuses signals not bound to the two devices, or outside the conversation', async () => {
    const server = new FakeServer();
    const alice = await client(server);
    const bob = await client(server);
    const carol = await client(server);
    const conversationId = await chat(alice, bob);
    await chat(carol, alice);
    const atAlice = signals(alice);

    // The signal names a source other than the device it goes to.
    expect(
      await bob.engine.sendFileSignal(
        alice.userId,
        alice.deviceId,
        request(bob, uuidv7(), conversationId),
      ),
    ).toMatchObject({ ok: false, code: 'INVALID' });
    // Carol is not in Alice and Bob's chat: her engine won't send for it…
    expect(
      await carol.engine.sendFileSignal(
        alice.userId,
        alice.deviceId,
        request(carol, alice.deviceId, conversationId),
      ),
    ).toMatchObject({ ok: false, code: 'NOT_ALLOWED' });
    // …and Alice's drops it even when it is sent past that check.
    expect(await alice.engine.mayShareFile(carol.userId, conversationId)).toBe(false);
    expect(await alice.engine.mayShareFile(bob.userId, conversationId)).toBe(true);
    expect(await alice.engine.mayShareFile(alice.userId, conversationId)).toBe(true);
    await alice.engine.idle();
    expect(atAlice).toEqual([]);
  });

  it('lets a group member outside the circle signal for the group, never for calls', async () => {
    const server = new FakeServer();
    const inCircle = new Set<string>();
    const alice = await client(server, { circle: (userId) => inCircle.has(userId) });
    const bob = await client(server);
    const carol = await client(server);
    inCircle.add(bob.userId);
    const direct = await chat(alice, bob);
    const { conversationId: groupId } = await alice.engine.createGroup({
      name: 'Trip',
      memberUserIds: [bob.userId, carol.userId],
    });
    await eventually(async () => (await carol.engine.getGroup(groupId)) !== undefined);
    const files = signals(alice);
    const calls: IncomingCallSignal[] = [];
    alice.engine.onCallSignal((s) => calls.push(s));

    // A pull for the group's file arrives…
    const pull = request(carol, alice.deviceId, groupId);
    expect(await carol.engine.sendFileSignal(alice.userId, alice.deviceId, pull)).toMatchObject({
      ok: true,
    });
    await eventually(() => files.length === 1);
    expect(files[0]!.signal.conversationId).toBe(groupId);
    // …a call invite from the same non-circle member does not.
    const invite: CallSignalData = {
      callId: uuidv7(),
      type: 'offer',
      callerDeviceId: carol.deviceId,
      calleeDeviceId: alice.deviceId,
      sdp: 'v=0\r\n',
      expiresAt: Date.now() + 45_000,
    };
    await carol.engine.sendCallSignal(alice.userId, alice.deviceId, invite);
    // Nor a file signal naming a chat Carol is not in.
    await carol.engine.sendFileSignal(alice.userId, alice.deviceId, {
      ...request(carol, alice.deviceId, groupId),
      conversationId: direct,
    });
    await alice.engine.idle();
    await carol.engine.idle();
    expect(calls).toEqual([]);
    expect(files).toHaveLength(1);
    expect(await alice.engine.mayShareFile(carol.userId, groupId)).toBe(true);
    expect(await alice.engine.mayShareFile(carol.userId, direct)).toBe(false);
  });

  it('lists the devices that may pull, and sends a direct manifest unheld from this device', async () => {
    const server = new FakeServer();
    const alice = await client(server);
    const aliceWeb = await client(server, { sameUserAs: alice, platform: 'web' });
    const bob = await client(server);
    const conversationId = await chat(alice, bob);
    const recipients = await alice.engine.directRecipients(conversationId);
    expect(recipients.map((r) => r.deviceId).sort()).toEqual(
      [aliceWeb.deviceId, bob.deviceId].sort(),
    );
    // Wi-Fi Direct candidates come from the cache alone, and never include browsers.
    server.apiDown = true;
    expect(await alice.engine.cachedRecipientPhones(conversationId)).toEqual([
      { userId: bob.userId, deviceId: bob.deviceId },
    ]);
    server.apiDown = false;

    const secrets = await encrypted(200_000);
    const manifest = buildManifest({
      attachmentId: uuidv7(),
      encrypted: secrets,
      mimeType: 'application/zip',
      fileName: 'big.zip',
      sourceDeviceId: alice.deviceId,
    });
    await expect(
      alice.engine.sendAttachment(conversationId, manifest, { held: true }),
    ).rejects.toBeInstanceOf(MessageActionError);
    await expect(bob.engine.sendAttachment(conversationId, manifest)).rejects.toBeInstanceOf(
      MessageActionError,
    );
    const sent = await alice.engine.sendAttachment(conversationId, manifest);
    expect(sent.attachment?.sourceDeviceId).toBe(alice.deviceId);
    await eventually(async () => {
      const messages = await bob.engine.listMessages(conversationId, { limit: 5 });
      return messages.some((m) => m.attachment?.sourceDeviceId === alice.deviceId);
    });
  });
});
