/**
 * What the transfer manager needs from a platform's WebRTC (ADR 0056): a peer connection with
 * one data channel. Browsers, react-native-webrtc and werift (the sim client) each adapt their
 * `RTCPeerConnection` and `RTCDataChannel` to these small interfaces.
 */
import type { Pipe } from './types';

export interface SessionDescription {
  type: 'offer' | 'answer' | 'pranswer' | 'rollback';
  sdp?: string;
}

/** `RTCIceCandidateInit`. */
export interface IceCandidate {
  candidate?: string;
  sdpMid?: string | null;
  sdpMLineIndex?: number | null;
  usernameFragment?: string | null;
}

/** `RTCIceServer`, as the server's TURN credentials route returns it. */
export interface IceServer {
  urls: string | string[];
  username?: string;
  credential?: string;
}

export type PeerConnectionState =
  'new' | 'connecting' | 'connected' | 'disconnected' | 'failed' | 'closed';

/** A data channel's events, set once by `channelPipe`. */
export interface ChannelHandlers {
  open(): void;
  close(): void;
  message(data: Uint8Array): void;
  /** `bufferedAmount` fell to the low threshold. */
  low(): void;
}

/** An ordered, reliable `RTCDataChannel` carrying binary messages. */
export interface DataChannelLike {
  readonly readyState: 'connecting' | 'open' | 'closing' | 'closed';
  readonly bufferedAmount: number;
  setLowThreshold(bytes: number): void;
  send(data: Uint8Array): void;
  close(): void;
  handlers(handlers: ChannelHandlers): void;
}

export interface DirectPeerEvents {
  /** A gathered local candidate; null when gathering is complete. */
  onIceCandidate(candidate: IceCandidate | null): void;
  onConnectionState(state: PeerConnectionState): void;
  /** The source side: the requester's channel arrived. */
  onChannel(channel: DataChannelLike): void;
}

export interface DirectPeer {
  createOffer(): Promise<SessionDescription>;
  createAnswer(): Promise<SessionDescription>;
  setLocalDescription(description: SessionDescription): Promise<void>;
  setRemoteDescription(description: SessionDescription): Promise<void>;
  addIceCandidate(candidate: IceCandidate): Promise<void>;
  /** The requester opens the transfer's channel before its offer. */
  createChannel(label: string): DataChannelLike;
  /** Once connected: whether the selected path goes through a relay (TURN). */
  route(): Promise<'direct' | 'relay' | undefined>;
  close(): void;
}

export interface DirectPeerOptions {
  iceServers: IceServer[];
  /** "Force relay (TURN)": `iceTransportPolicy: 'relay'`. */
  relayOnly: boolean;
}

export interface DirectPlatform {
  /** Short-lived TURN credentials plus STUN (`GET /v1/calls/turn-credentials`). */
  iceServers(): Promise<IceServer[]>;
  createPeer(options: DirectPeerOptions, events: DirectPeerEvents): Promise<DirectPeer>;
}

/** The label of every transfer's channel. */
export const DIRECT_CHANNEL_LABEL = 'pingdost-file';

/** A `Pipe` over a data channel; `opened` resolves when it can carry frames. */
export function channelPipe(channel: DataChannelLike): Pipe & { opened: Promise<void> } {
  const frames = new Set<(frame: Uint8Array) => void>();
  const closes = new Set<() => void>();
  let drainers: { below: number; resolve: () => void }[] = [];
  let closed = channel.readyState === 'closed' || channel.readyState === 'closing';
  let resolveOpen: () => void = () => undefined;
  let rejectOpen: (error: Error) => void = () => undefined;
  const opened = new Promise<void>((resolve, reject) => {
    resolveOpen = resolve;
    rejectOpen = reject;
  });
  // A rejection nobody waits for must not surface as unhandled.
  opened.catch(() => undefined);

  const settleDrainers = () => {
    const amount = closed ? 0 : channel.bufferedAmount;
    const ready = drainers.filter((d) => amount <= d.below);
    drainers = drainers.filter((d) => amount > d.below);
    for (const d of ready) d.resolve();
    if (drainers.length > 0) {
      const lowest = Math.min(...drainers.map((d) => d.below));
      channel.setLowThreshold(lowest);
    }
  };

  const markClosed = () => {
    if (closed && closes.size === 0) return;
    closed = true;
    rejectOpen(new Error('channel closed'));
    settleDrainers();
    for (const listener of [...closes]) listener();
    closes.clear();
  };

  // Frames that came before anyone listened. Found on a phone serving a browser: the browser's
  // `want` arrived while the phone was still reading the connection's stats, was dropped, and
  // both sides then waited for each other.
  const early: Uint8Array[] = [];
  const replay = () => {
    while (early.length > 0 && frames.size > 0) {
      const frame = early.shift()!;
      for (const listener of [...frames]) listener(frame);
    }
  };

  channel.handlers({
    open: () => resolveOpen(),
    close: markClosed,
    message: (data) => {
      if (frames.size === 0 || early.length > 0) {
        early.push(data);
        return;
      }
      for (const listener of frames) listener(data);
    },
    low: settleDrainers,
  });
  if (channel.readyState === 'open') resolveOpen();
  if (closed) rejectOpen(new Error('channel closed'));

  return {
    opened,
    get bufferedAmount() {
      return closed ? 0 : channel.bufferedAmount;
    },
    get closed() {
      return closed;
    },
    send(frame) {
      if (closed) throw new Error('pipe closed');
      channel.send(frame);
    },
    drained(bytes) {
      if (closed || channel.bufferedAmount <= bytes) return Promise.resolve();
      return new Promise<void>((resolve) => {
        drainers.push({ below: bytes, resolve });
        settleDrainers();
      });
    },
    onFrame(listener) {
      frames.add(listener);
      // The queued frames reach it after the caller finished subscribing.
      if (early.length > 0) queueMicrotask(replay);
      return () => frames.delete(listener);
    },
    onClose(listener) {
      if (closed) {
        listener();
        return () => undefined;
      }
      closes.add(listener);
      return () => closes.delete(listener);
    },
    close() {
      if (!closed) channel.close();
      markClosed();
    },
  };
}
