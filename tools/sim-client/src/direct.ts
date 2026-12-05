/**
 * Direct files for the headless sim client (ADR 0056): the shared `DirectTransfers` on the
 * engine's E2EE file signaling, with werift data channels as the pipe. It sends files with no
 * copy (each chunk is encrypted again from the original bytes when a device pulls it) and
 * pulls files others send it into memory, then decrypts and checks them.
 */
import { RTCPeerConnection, type RTCDataChannel } from 'werift';

import { callsApi } from '@pingdost/api-client';
import {
  buildManifest,
  decryptStream,
  encryptStream,
  type EncryptedAttachment,
} from '@pingdost/attachments';
import type { CryptoProvider } from '@pingdost/crypto';
import {
  DIRECT_OFFER_TTL_MS,
  DirectTransfers,
  plaintextSource,
  TransferError,
  type DataChannelLike,
  type DirectPlatform,
  type FileSink,
  type IceServer,
  type Offer,
  type OfferStore,
  type TransferProgress,
} from '@pingdost/file-transfer';
import { attachmentDecryptInput, type MessageRecord } from '@pingdost/message-engine';
import { uuidv7 } from '@pingdost/protocol';

import type { SimClient } from './client';

/** werift takes one URL per server, UDP TURN only. */
function weriftServers(
  servers: IceServer[],
): { urls: string; username?: string; credential?: string }[] {
  const out: { urls: string; username?: string; credential?: string }[] = [];
  for (const server of servers) {
    for (const url of Array.isArray(server.urls) ? server.urls : [server.urls]) {
      if (/transport=tcp/i.test(url) || url.startsWith('turns:')) continue;
      out.push({
        urls: url.replace(/\?.*$/, ''),
        ...(server.username ? { username: server.username } : {}),
        ...(server.credential ? { credential: server.credential } : {}),
      });
    }
  }
  return out;
}

function weriftChannel(channel: RTCDataChannel): DataChannelLike {
  return {
    get readyState() {
      return channel.readyState;
    },
    get bufferedAmount() {
      return channel.bufferedAmount;
    },
    setLowThreshold: (bytes) => {
      channel.bufferedAmountLowThreshold = bytes;
    },
    send: (data) => channel.send(Buffer.from(data.buffer, data.byteOffset, data.byteLength)),
    close: () => channel.close(),
    handlers: (handlers) => {
      channel.stateChanged.subscribe((state) => {
        if (state === 'open') handlers.open();
        if (state === 'closed') handlers.close();
      });
      channel.onMessage.subscribe((data) => {
        if (typeof data === 'string') return;
        handlers.message(new Uint8Array(data.buffer, data.byteOffset, data.byteLength));
      });
      channel.bufferedAmountLow.subscribe(() => handlers.low());
    },
  };
}

export function weriftDirectPlatform(client: SimClient): DirectPlatform {
  const calls = callsApi(client.api);
  return {
    iceServers: async () => (await calls.turnCredentials()).iceServers,
    createPeer: (options, events) => {
      const pc = new RTCPeerConnection({
        iceServers: weriftServers(options.iceServers),
        iceTransportPolicy: options.relayOnly ? 'relay' : 'all',
      });
      pc.onIceCandidate.subscribe((candidate) => {
        events.onIceCandidate(
          candidate
            ? {
                candidate: candidate.candidate,
                sdpMid: candidate.sdpMid ?? null,
                sdpMLineIndex: candidate.sdpMLineIndex ?? null,
              }
            : null,
        );
      });
      pc.connectionStateChange.subscribe((state) => events.onConnectionState(state));
      pc.onDataChannel.subscribe((channel) => events.onChannel(weriftChannel(channel)));
      return Promise.resolve({
        createOffer: async () => {
          const offer = await pc.createOffer();
          return { type: 'offer', sdp: offer.sdp };
        },
        createAnswer: async () => {
          const answer = await pc.createAnswer();
          return { type: 'answer', sdp: answer.sdp };
        },
        setLocalDescription: async (description) => {
          await pc.setLocalDescription(description as { type: 'offer' | 'answer'; sdp: string });
        },
        setRemoteDescription: async (description) => {
          await pc.setRemoteDescription(description);
        },
        addIceCandidate: (candidate) =>
          pc.addIceCandidate({
            candidate: candidate.candidate ?? '',
            sdpMid: candidate.sdpMid ?? undefined,
            sdpMLineIndex: candidate.sdpMLineIndex ?? undefined,
          }),
        createChannel: (label) => weriftChannel(pc.createDataChannel(label, { ordered: true })),
        // werift has no candidate-pair stats: a relay is known only when it was forced.
        route: () => Promise.resolve(options.relayOnly ? 'relay' : undefined),
        close: () => void pc.close(),
      });
    },
  };
}

/** An in-memory sink that keeps the ciphertext for decryption. */
class BufferSink implements FileSink {
  readonly #chunks: Uint8Array[] = [];
  have = () => Promise.resolve(this.#chunks.length);
  write = (index: number, data: Uint8Array) => {
    if (index !== this.#chunks.length) return Promise.reject(new Error('out of order'));
    this.#chunks.push(data.slice());
    return Promise.resolve();
  };
  finish = () => Promise.resolve();
  ciphertext = () => Buffer.concat(this.#chunks);
}

interface SimOffer extends Offer {
  plaintext: Uint8Array;
  encrypted: EncryptedAttachment;
}

export interface SimDirectOptions {
  /**
   * Settings → Calls → Force relay: pulls and serves go through TURN only, so files of 100 MB
   * or more are neither pulled nor served.
   */
  relayOnly?: boolean;
  connectTimeoutMs?: number;
  log?: (line: string) => void;
}

export interface SimDirect {
  readonly transfers: DirectTransfers;
  /** Sends `bytes` as a direct file; this sim serves it from memory without a copy. */
  sendFile(
    conversationId: string,
    bytes: Uint8Array,
    options?: { mimeType?: string; fileName?: string; caption?: string },
  ): Promise<MessageRecord>;
  /** Pulls an incoming direct file, then decrypts and checks it. */
  fetch(message: MessageRecord): Promise<Uint8Array>;
  /** The devices that finished pulling a file this sim sent. */
  doneDevices(attachmentId: string): string[];
  /** Stop sharing. */
  stop(attachmentId: string): void;
  dispose(): void;
}

async function* once(bytes: Uint8Array): AsyncGenerator<Uint8Array> {
  await Promise.resolve();
  yield bytes;
}

/** Encrypts in 8 MiB slices so a big file never needs two whole extra copies. */
async function* slices(bytes: Uint8Array): AsyncGenerator<Uint8Array> {
  const size = 8 * 1_048_576;
  for (let offset = 0; offset < bytes.length; offset += size) {
    await Promise.resolve();
    yield bytes.subarray(offset, offset + size);
  }
  if (bytes.length === 0) yield bytes;
}

export function simDirect(
  client: SimClient,
  crypto: CryptoProvider,
  options: SimDirectOptions = {},
): SimDirect {
  const log = options.log ?? ((line: string) => console.log(line));
  const offers = new Map<string, SimOffer>();
  const store: OfferStore = {
    get: (attachmentId) => Promise.resolve(offers.get(attachmentId)),
    source: (offer) => {
      const held = offers.get(offer.attachmentId);
      if (!held) return Promise.reject(new TransferError('refused', 'not_found'));
      return Promise.resolve(
        plaintextSource(crypto, {
          key: held.encrypted.key,
          noncePrefix: held.encrypted.noncePrefix,
          plaintextSize: held.plaintext.length,
          chunkHashes: Buffer.concat(held.encrypted.chunkHashes),
          read: (offset, length) =>
            Promise.resolve(held.plaintext.subarray(offset, offset + length)),
        }),
      );
    },
    markDone: (attachmentId, deviceId) => {
      const offer = offers.get(attachmentId);
      if (offer && !offer.doneDeviceIds.includes(deviceId)) offer.doneDeviceIds.push(deviceId);
      return Promise.resolve();
    },
  };

  const transfers = new DirectTransfers({
    self: { userId: client.userId, deviceId: client.deviceId },
    signaling: {
      send: (userId, deviceId, signal) => client.engine.sendFileSignal(userId, deviceId, signal),
      onSignal: (listener) => client.engine.onFileSignal(listener),
    },
    platform: weriftDirectPlatform(client),
    offers: store,
    sha256: (data) => crypto.sha256(data),
    relayOnly: () => options.relayOnly ?? false,
    ...(options.connectTimeoutMs ? { connectTimeoutMs: options.connectTimeoutMs } : {}),
  });

  // One line per state change, and every 25 % while bytes move.
  const shown = new Map<string, string>();
  transfers.onProgress((p: TransferProgress) => {
    const percent = p.total > 0 ? Math.floor((p.bytes / p.total) * 4) * 25 : 0;
    const key = `${p.state}:${p.state === 'transferring' ? percent : ''}`;
    if (shown.get(p.id) === key) return;
    shown.set(p.id, key);
    const speed =
      p.bytesPerSecond > 0 ? `, ${(p.bytesPerSecond / 1_048_576).toFixed(1)} MiB/s` : '';
    const error = p.error ? ` (${p.error.message})` : '';
    log(
      `  file ${p.direction === 'up' ? '→' : '←'} ${p.attachmentId.slice(-6)} ${p.state}${p.state === 'transferring' ? ` ${percent}%` : ''}${p.route ? ` via ${p.route}` : ''}${speed}${error}`,
    );
    if (p.state === 'done' || p.state === 'failed') shown.delete(p.id);
  });

  return {
    transfers,
    async sendFile(conversationId, bytes, fileOptions = {}) {
      const stream = encryptStream(crypto, slices(bytes));
      let encrypted: EncryptedAttachment;
      // The ciphertext is thrown away: only the hashes are kept (ADR 0056 §5).
      for (;;) {
        const next = await stream.next();
        if (next.done) {
          encrypted = next.value;
          break;
        }
      }
      const attachmentId = uuidv7();
      const manifest = buildManifest({
        attachmentId,
        encrypted,
        mimeType: fileOptions.mimeType ?? 'application/octet-stream',
        ...(fileOptions.fileName ? { fileName: fileOptions.fileName } : {}),
        ...(fileOptions.caption ? { caption: fileOptions.caption } : {}),
        sourceDeviceId: client.deviceId,
      });
      const recipients = await client.engine.directRecipients(conversationId);
      const message = await client.engine.sendAttachment(conversationId, manifest);
      offers.set(attachmentId, {
        attachmentId,
        messageId: message.messageId,
        conversationId,
        plaintextSize: bytes.length,
        allowedDeviceIds: recipients.map((r) => r.deviceId),
        doneDeviceIds: [],
        expiresAt: Date.now() + DIRECT_OFFER_TTL_MS,
        stopped: false,
        plaintext: bytes,
        encrypted,
      });
      return message;
    },
    async fetch(message) {
      const info = message.attachment;
      if (!info?.sourceDeviceId) throw new Error('not a direct file');
      const sink = new BufferSink();
      const handle = transfers.download({
        peerUserId: message.senderUserId,
        messageId: message.messageId,
        conversationId: message.conversationId,
        attachmentId: info.attachmentId,
        sourceDeviceId: info.sourceDeviceId,
        plaintextSize: info.plaintextSize,
        ciphertextSize: info.ciphertextSize,
        chunkCount: info.chunkCount,
        chunkHashListSha256: Buffer.from(info.chunkHashListSha256, 'base64'),
        sink,
      });
      await handle.result;
      const pieces: Uint8Array[] = [];
      for await (const piece of decryptStream(
        crypto,
        attachmentDecryptInput(info),
        once(sink.ciphertext()),
      )) {
        pieces.push(piece);
      }
      const plain = Buffer.concat(pieces);
      if (plain.length !== info.plaintextSize) throw new Error('size mismatch');
      return plain;
    },
    doneDevices: (attachmentId) => [...(offers.get(attachmentId)?.doneDeviceIds ?? [])],
    stop(attachmentId) {
      const offer = offers.get(attachmentId);
      if (offer) offer.stopped = true;
      transfers.stopServing(attachmentId);
    },
    dispose: () => transfers.dispose(),
  };
}
