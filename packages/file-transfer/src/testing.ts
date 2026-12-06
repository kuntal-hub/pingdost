/**
 * Test doubles for direct transfers (ADR 0056):
 * - `MemorySink`, `MemoryOfferStore`: the receiver's copy and the sender's offers in memory;
 * - `pipePair()`: two connected in-memory pipes with a send queue and backpressure;
 * - `FakeFileSignalingHub`: devices relay `FileSignalData` like the server's ephemeral relay
 *   (RECIPIENT_OFFLINE for a device that is not online);
 * - `FakeDirectNetwork`: peers that connect once offer, answer and candidates crossed. With
 *   `directBlocked`, only a pair with a TURN server connects (route `relay`); `blocked` keeps
 *   everything apart; `cutAfterBytes` drops connections once that much has flowed.
 */
import { CIPHERTEXT_CHUNK_SIZE } from '@pingdost/attachments';
import type { FileSignalData, IncomingFileSignal } from '@pingdost/protocol';

import { bytesEqual, concatBytes } from './bytes';
import type { DirectSignaling, Offer, OfferStore, SignalResult } from './manager';
import type { FrameSocket } from './nearby';
import type { FileSink, FileSource, Pipe, Sha256 } from './types';
import {
  channelPipe,
  type ChannelHandlers,
  type DataChannelLike,
  type DirectPeer,
  type DirectPeerEvents,
  type DirectPeerOptions,
  type DirectPlatform,
  type IceCandidate,
  type IceServer,
  type SessionDescription,
} from './webrtc';

export class MemorySink implements FileSink {
  readonly chunks: Uint8Array[] = [];
  finished = false;
  /** `write` throws on this chunk once (a full disk, say). */
  failAt: number | undefined;

  constructor(private readonly expected?: { sha256: Sha256; ciphertextSha256: Uint8Array }) {}

  have(): Promise<number> {
    return Promise.resolve(this.chunks.length);
  }

  write(index: number, ciphertext: Uint8Array): Promise<void> {
    if (index !== this.chunks.length) return Promise.reject(new Error('out of order'));
    if (this.failAt === index) {
      this.failAt = undefined;
      return Promise.reject(new Error('disk full'));
    }
    this.chunks.push(ciphertext.slice());
    return Promise.resolve();
  }

  finish(): Promise<void> {
    if (this.expected) {
      const digest = this.expected.sha256(this.bytes());
      if (!bytesEqual(digest, this.expected.ciphertextSha256)) {
        return Promise.reject(new Error('ciphertext hash mismatch'));
      }
    }
    this.finished = true;
    return Promise.resolve();
  }

  bytes(): Uint8Array {
    return concatBytes(this.chunks);
  }
}

/** Offers backed by a function that makes each one's source. */
export class MemoryOfferStore implements OfferStore {
  readonly offers = new Map<string, Offer>();
  readonly sources = new Map<string, () => FileSource>();

  add(offer: Offer, source: () => FileSource): void {
    this.offers.set(offer.attachmentId, offer);
    this.sources.set(offer.attachmentId, source);
  }

  get(attachmentId: string): Promise<Offer | undefined> {
    const offer = this.offers.get(attachmentId);
    return Promise.resolve(offer ? structuredClone(offer) : undefined);
  }

  source(offer: Offer): Promise<FileSource> {
    const make = this.sources.get(offer.attachmentId);
    if (!make) return Promise.reject(new Error('no source'));
    return Promise.resolve(make());
  }

  markDone(attachmentId: string, deviceId: string): Promise<void> {
    const offer = this.offers.get(attachmentId);
    if (offer && !offer.doneDeviceIds.includes(deviceId)) offer.doneDeviceIds.push(deviceId);
    return Promise.resolve();
  }
}

/** A ciphertext held in memory, served chunk by chunk. */
export function memorySource(ciphertext: Uint8Array, chunkHashes: Uint8Array): FileSource {
  const chunkCount = chunkHashes.length / 32;
  return {
    chunkCount,
    ciphertextSize: ciphertext.length,
    chunkHashes: () => Promise.resolve(chunkHashes),
    readChunk: (index) =>
      Promise.resolve(
        ciphertext.slice(index * CIPHERTEXT_CHUNK_SIZE, (index + 1) * CIPHERTEXT_CHUNK_SIZE),
      ),
  };
}

// Data channels

class FakeChannel implements DataChannelLike {
  readyState: DataChannelLike['readyState'] = 'connecting';
  bufferedAmount = 0;
  #low = 0;
  #handlers: ChannelHandlers | undefined;
  other: FakeChannel | undefined;
  /** Bytes delivered across this pair so far (both ways). */
  onDelivered: ((bytes: number) => void) | undefined;

  setLowThreshold(bytes: number): void {
    this.#low = bytes;
  }

  handlers(handlers: ChannelHandlers): void {
    this.#handlers = handlers;
  }

  open(): void {
    if (this.readyState !== 'connecting') return;
    this.readyState = 'open';
    setTimeout(() => this.#handlers?.open(), 0);
  }

  send(data: Uint8Array): void {
    if (this.readyState !== 'open') throw new Error('channel not open');
    const copy = data.slice();
    this.bufferedAmount += copy.length;
    // The "network" moves one message per tick.
    setTimeout(() => {
      if (this.readyState !== 'open') return;
      this.bufferedAmount -= copy.length;
      if (this.bufferedAmount <= this.#low) this.#handlers?.low();
      const other = this.other;
      if (other?.readyState === 'open') {
        other.#handlers?.message(copy);
        this.onDelivered?.(copy.length);
      }
    }, 0);
  }

  close(): void {
    this.#shut();
    this.other?.shutFromPeer();
  }

  /** The other end closed. */
  shutFromPeer(): void {
    this.#shut();
  }

  #shut(): void {
    if (this.readyState === 'closed') return;
    this.readyState = 'closed';
    this.bufferedAmount = 0;
    setTimeout(() => this.#handlers?.close(), 0);
  }
}

/** Two connected pipes (in-memory), for protocol tests. */
export function pipePair(): [Pipe, Pipe] {
  const a = new FakeChannel();
  const b = new FakeChannel();
  a.other = b;
  b.other = a;
  const pipes: [Pipe, Pipe] = [channelPipe(a), channelPipe(b)];
  a.open();
  b.open();
  return pipes;
}

// Wi-Fi Direct sockets

/** One end of an in-memory TCP connection carrying whole frames (Phase 52). */
export class FakeFrameSocket implements FrameSocket {
  other: FakeFrameSocket | undefined;
  closed = false;
  /** Frames written by this end (all of them, in order). */
  readonly written: Uint8Array[] = [];
  /** Bytes this end wrote. */
  bytes = 0;
  /** Drop the connection once this end has written this many bytes. */
  cutAfterBytes: number | undefined;
  /**
   * The other phone vanishes (Wi-Fi off) once this end has written this many bytes: no FIN, so
   * later writes hang until this end closes, and nothing more arrives on either side.
   */
  vanishAfterBytes: number | undefined;
  #vanished = false;
  readonly #hung: (() => void)[] = [];
  readonly #inbox: Uint8Array[] = [];
  #reader: ((frames: Uint8Array[] | null) => void) | undefined;

  write(frames: Uint8Array[]): Promise<void> {
    if (this.closed) return Promise.reject(new Error('closed'));
    if (this.#vanished) {
      return new Promise((_, reject) => this.#hung.push(() => reject(new Error('closed'))));
    }
    if (this.vanishAfterBytes !== undefined && this.bytes >= this.vanishAfterBytes) {
      this.#vanished = true;
      if (this.other) this.other.#vanished = true;
      return this.write(frames);
    }
    const copies = frames.map((f) => f.slice());
    this.written.push(...copies);
    this.bytes += copies.reduce((sum, f) => sum + f.length, 0);
    // The OS takes it at once; it arrives on the next tick.
    setTimeout(() => this.other?.deliver(copies), 0);
    if (this.cutAfterBytes !== undefined && this.bytes >= this.cutAfterBytes) {
      this.cutAfterBytes = undefined;
      setTimeout(() => this.close(), 0);
    }
    return Promise.resolve();
  }

  read(): Promise<Uint8Array[] | null> {
    if (this.#inbox.length > 0) return Promise.resolve(this.#inbox.splice(0));
    if (this.closed) return Promise.resolve(null);
    return new Promise((resolve) => {
      this.#reader = resolve;
    });
  }

  deliver(frames: Uint8Array[]): void {
    if (this.closed || this.#vanished) return;
    const reader = this.#reader;
    if (reader) {
      this.#reader = undefined;
      reader(frames);
    } else {
      this.#inbox.push(...frames);
    }
  }

  close(): void {
    if (this.closed) return;
    this.closed = true;
    const reader = this.#reader;
    this.#reader = undefined;
    reader?.(null);
    for (const fail of this.#hung.splice(0)) fail();
    // Like TCP's FIN: after what was already written arrives. A vanished phone gets none.
    if (!this.#vanished) setTimeout(() => this.other?.close(), 0);
  }
}

/** A connected socket pair: [the receiver's, the group owner's]. */
export function frameSocketPair(): [FakeFrameSocket, FakeFrameSocket] {
  const a = new FakeFrameSocket();
  const b = new FakeFrameSocket();
  a.other = b;
  b.other = a;
  return [a, b];
}

// Signaling

interface HubDevice {
  userId: string;
  online: boolean;
  listeners: Set<(signal: IncomingFileSignal) => void>;
}

export class FakeFileSignalingHub {
  readonly #devices = new Map<string, HubDevice>();
  readonly sent: { from: string; to: string; signal: FileSignalData; delivered: boolean }[] = [];

  device(userId: string, deviceId: string): DirectSignaling {
    const device: HubDevice = { userId, online: true, listeners: new Set() };
    this.#devices.set(deviceId, device);
    return {
      send: (peerUserId, to, signal): Promise<SignalResult> => {
        const sender = this.#devices.get(deviceId)!;
        const recipient = this.#devices.get(to);
        if (!sender.online) return Promise.resolve({ ok: false, code: 'OFFLINE', retryable: true });
        if (recipient?.userId !== peerUserId) {
          return Promise.resolve({ ok: false, code: 'UNKNOWN_DEVICE', retryable: false });
        }
        this.sent.push({ from: deviceId, to, signal, delivered: recipient.online });
        if (!recipient.online) {
          return Promise.resolve({ ok: false, code: 'RECIPIENT_OFFLINE', retryable: true });
        }
        const message: IncomingFileSignal = {
          fromUserId: sender.userId,
          fromDeviceId: deviceId,
          signal: structuredClone(signal),
        };
        setTimeout(() => {
          if (!recipient.online) return;
          for (const listener of recipient.listeners) listener(message);
        }, 0);
        return Promise.resolve({ ok: true });
      },
      onSignal: (listener) => {
        device.listeners.add(listener);
        return () => device.listeners.delete(listener);
      },
    };
  }

  setOnline(deviceId: string, online: boolean): void {
    this.#devices.get(deviceId)!.online = online;
  }

  count(type: FileSignalData['type']): number {
    return this.sent.filter((s) => s.signal.type === type).length;
  }
}

// WebRTC

const hasTurn = (servers: IceServer[]) =>
  servers.some((s) => (Array.isArray(s.urls) ? s.urls : [s.urls]).some((u) => /^turns?:/i.test(u)));

class FakeDirectPeer implements DirectPeer {
  localDescription: SessionDescription | null = null;
  remote: SessionDescription | null = null;
  partner: string | undefined;
  readonly remoteCandidates: IceCandidate[] = [];
  channel: FakeChannel | undefined;
  connected = false;
  closed = false;
  routeKind: 'direct' | 'relay' | undefined;

  constructor(
    readonly id: string,
    readonly options: DirectPeerOptions,
    readonly events: DirectPeerEvents,
    private readonly network: FakeDirectNetwork,
  ) {}

  createOffer(): Promise<SessionDescription> {
    return Promise.resolve({ type: 'offer', sdp: `fake ${this.id}` });
  }

  createAnswer(): Promise<SessionDescription> {
    if (!this.remote) return Promise.reject(new Error('no remote offer'));
    return Promise.resolve({ type: 'answer', sdp: `fake ${this.id}` });
  }

  setLocalDescription(description: SessionDescription): Promise<void> {
    if (this.closed) return Promise.reject(new Error('closed'));
    this.localDescription = description;
    setTimeout(() => {
      if (this.closed) return;
      this.events.onIceCandidate({
        candidate: `candidate:${this.id}:1`,
        sdpMid: '0',
        sdpMLineIndex: 0,
      });
      this.events.onIceCandidate(null);
    }, 1);
    this.network.check();
    return Promise.resolve();
  }

  setRemoteDescription(description: SessionDescription): Promise<void> {
    if (this.closed) return Promise.reject(new Error('closed'));
    this.remote = description;
    this.partner = (description.sdp ?? '').split(' ')[1];
    this.network.check();
    return Promise.resolve();
  }

  addIceCandidate(candidate: IceCandidate): Promise<void> {
    if (this.closed) return Promise.reject(new Error('closed'));
    this.remoteCandidates.push(candidate);
    this.network.check();
    return Promise.resolve();
  }

  createChannel(): DataChannelLike {
    this.channel = new FakeChannel();
    return this.channel;
  }

  route(): Promise<'direct' | 'relay' | undefined> {
    return Promise.resolve(this.routeKind);
  }

  close(): void {
    if (this.closed) return;
    this.closed = true;
    this.connected = false;
    this.channel?.close();
  }

  hasCandidateOf(other: FakeDirectPeer): boolean {
    return this.remoteCandidates.some((c) => (c.candidate ?? '').split(':')[1] === other.id);
  }
}

export interface FakeDirectPlatform extends DirectPlatform {
  readonly peers: FakeDirectPeer[];
  iceServerList: IceServer[];
}

export class FakeDirectNetwork {
  readonly #peers = new Map<string, FakeDirectPeer>();
  #next = 0;
  #delivered = 0;
  /** Nothing connects. */
  blocked = false;
  /** Only a pair where one side offers TURN connects, through the relay. */
  directBlocked = false;
  /** Drop every connection once this many bytes flowed (then clear it). */
  cutAfterBytes: number | undefined;

  platform(name: string): FakeDirectPlatform {
    const platform: FakeDirectPlatform = {
      peers: [],
      iceServerList: [
        { urls: ['stun:stun.test:3478'] },
        { urls: 'turn:turn.test:3478?transport=tcp', username: 'u', credential: 'c' },
      ],
      iceServers: () => Promise.resolve(structuredClone(platform.iceServerList)),
      createPeer: (options, events) => {
        const peer = new FakeDirectPeer(`${name}#${++this.#next}`, options, events, this);
        this.#peers.set(peer.id, peer);
        platform.peers.push(peer);
        return Promise.resolve(peer);
      },
    };
    return platform;
  }

  /** Every connected pair loses its connection. */
  drop(): void {
    for (const peer of this.#peers.values()) {
      if (!peer.connected) continue;
      peer.connected = false;
      peer.channel?.close();
      setTimeout(() => peer.events.onConnectionState('disconnected'), 0);
    }
  }

  check(): void {
    if (this.blocked) return;
    for (const a of this.#peers.values()) {
      const b = a.partner ? this.#peers.get(a.partner) : undefined;
      if (!b || a.closed || b.closed || a.connected || b.partner !== a.id) continue;
      if (!a.localDescription || !b.localDescription || !a.remote || !b.remote) continue;
      if (!a.hasCandidateOf(b) || !b.hasCandidateOf(a)) continue;
      const turn = hasTurn(a.options.iceServers) || hasTurn(b.options.iceServers);
      const forced = a.options.relayOnly || b.options.relayOnly;
      if ((this.directBlocked || forced) && !turn) continue;
      const route = this.directBlocked || forced ? 'relay' : 'direct';
      a.connected = true;
      b.connected = true;
      a.routeKind = route;
      b.routeKind = route;
      const offerer = a.channel ? a : b;
      const answerer = offerer === a ? b : a;
      const near = offerer.channel!;
      const far = new FakeChannel();
      answerer.channel = far;
      near.other = far;
      far.other = near;
      const delivered = (bytes: number) => {
        this.#delivered += bytes;
        if (this.cutAfterBytes !== undefined && this.#delivered >= this.cutAfterBytes) {
          this.cutAfterBytes = undefined;
          this.drop();
        }
      };
      near.onDelivered = delivered;
      far.onDelivered = delivered;
      setTimeout(() => {
        if (a.closed || b.closed) return;
        a.events.onConnectionState('connected');
        b.events.onConnectionState('connected');
        answerer.events.onChannel(far);
        near.open();
        far.open();
      }, 0);
    }
  }

  /** Fails every peer that has not connected (ICE gave up). */
  failPending(): void {
    for (const peer of this.#peers.values()) {
      if (!peer.connected && !peer.closed) peer.events.onConnectionState('failed');
    }
  }
}
