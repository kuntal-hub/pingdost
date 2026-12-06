/**
 * Direct files over Wi-Fi Direct (Phase 52, ADR 0056 §8). The sender's phone is the group owner
 * and listens on a TCP port; each receiver learned the group, its passphrase, the port and a
 * token from a NEARBY_OFFER that came over the proved Bluetooth link inside Olm. On the socket,
 * the receiver's first frame is `hello{token}`, then the usual pull (`want`, hashes, chunks,
 * `done`). The token binds the socket to one receiving device and one file, so anyone else who
 * joins the group (the passphrase is shared) gets nothing.
 *
 * Platforms bring a `FrameSocket` (the native module frames the TCP stream: whole frames,
 * several per call, so the bridge is crossed once per batch rather than once per frame).
 */
import {
  create,
  decodeDirectFrame,
  DirectFrameSchema,
  encodeDirectFrame,
  type FileTransferReason,
} from '@pingdost/protocol';

import { bytesEqual } from './bytes';
import { closedWithin, fetchFile, sendStop, serveFile, type FetchOptions } from './protocol';
import { DIRECT_MAX_UPLOADS } from './route';
import { TransferError, type FileSource, type Pipe } from './types';

/** Random bytes in each NEARBY_OFFER token. */
export const NEARBY_TOKEN_BYTES = 32;
/** How long a socket may stay silent before its hello. */
export const NEARBY_HELLO_TIMEOUT_MS = 10_000;

/** A framed, reliable byte connection (a TCP socket inside the Wi-Fi Direct group). */
export interface FrameSocket {
  /** Writes these frames in order; resolves once the OS took them. Rejects once closed. */
  write(frames: Uint8Array[]): Promise<void>;
  /** The next frames that arrived (at least one), or null once the socket closed. */
  read(): Promise<Uint8Array[] | null>;
  close(): void;
}

/**
 * A write the OS has not taken for this long means the other phone is gone without closing
 * (Wi-Fi off, out of range: TCP sends no FIN): the socket is closed. A receiver that is only
 * slow takes a batch well within it.
 */
export const NEARBY_STALL_MS = 30_000;

export interface SocketPipeOptions {
  stallMs?: number;
}

/**
 * A `Pipe` over a `FrameSocket`. Frames sent in one turn go out as one write; `bufferedAmount`
 * counts what the OS has not taken yet. While the consumer asks (`pauseReading`), nothing more
 * is read, so TCP holds the sender back.
 */
export function socketPipe(socket: FrameSocket, options: SocketPipeOptions = {}): Pipe {
  const stallMs = options.stallMs ?? NEARBY_STALL_MS;
  const frames = new Set<(frame: Uint8Array) => void>();
  const closes = new Set<() => void>();
  let drainers: { below: number; resolve: () => void }[] = [];
  let closed = false;
  let buffered = 0;
  let batch: Uint8Array[] = [];
  let writing: Promise<void> = Promise.resolve();
  let resumeReading: (() => void) | undefined;
  let paused = false;

  const settle = () => {
    const amount = closed ? 0 : buffered;
    const ready = drainers.filter((d) => amount <= d.below);
    drainers = drainers.filter((d) => amount > d.below);
    for (const d of ready) d.resolve();
  };

  const shut = () => {
    if (closed) return;
    closed = true;
    buffered = 0;
    batch = [];
    socket.close();
    resumeReading?.();
    settle();
    for (const listener of [...closes]) listener();
    closes.clear();
  };

  void (async () => {
    try {
      for (;;) {
        if (paused) await new Promise<void>((resolve) => (resumeReading = resolve));
        resumeReading = undefined;
        if (closed) break;
        const got = await socket.read();
        if (got === null || closed) break;
        for (const frame of got) for (const listener of [...frames]) listener(frame);
      }
    } catch {
      // A reset: the same as a close.
    }
    shut();
  })();

  return {
    get bufferedAmount() {
      return closed ? 0 : buffered;
    },
    get closed() {
      return closed;
    },
    send(frame) {
      if (closed) throw new Error('pipe closed');
      buffered += frame.length;
      batch.push(frame);
      if (batch.length > 1) return;
      queueMicrotask(() => {
        const out = batch;
        batch = [];
        if (out.length === 0 || closed) return;
        const bytes = out.reduce((sum, f) => sum + f.length, 0);
        writing = writing.then(async () => {
          if (closed) return;
          const stall = setTimeout(shut, stallMs);
          try {
            await socket.write(out);
            buffered -= bytes;
            settle();
          } catch {
            shut();
          } finally {
            clearTimeout(stall);
          }
        });
      });
    },
    drained(bytes) {
      if (closed || buffered <= bytes) return Promise.resolve();
      return new Promise<void>((resolve) => drainers.push({ below: bytes, resolve }));
    },
    onFrame(listener) {
      frames.add(listener);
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
      // Let what was queued leave first, as a data channel would (a stalled write gives up).
      void writing.then(shut);
    },
    pauseReading(pause) {
      paused = pause;
      if (!pause) resumeReading?.();
    },
  };
}

/** The receiver's first frame. */
export function sendHello(pipe: Pipe, token: Uint8Array): void {
  pipe.send(
    encodeDirectFrame(create(DirectFrameSchema, { frame: { case: 'hello', value: { token } } })),
  );
}

/**
 * Waits for the hello. Returns its token and a pipe that hands the frames after it (a `want`
 * may already be here) to its first listener.
 */
export function readHello(
  pipe: Pipe,
  timeoutMs = NEARBY_HELLO_TIMEOUT_MS,
): Promise<{ token: Uint8Array; pipe: Pipe }> {
  return new Promise((resolve, reject) => {
    const early: Uint8Array[] = [];
    let token: Uint8Array | undefined;
    let forward: ((frame: Uint8Array) => void) | undefined;
    const timer = setTimeout(
      () => fail(new TransferError('lost', undefined, 'no hello')),
      timeoutMs,
    );
    const offClose = pipe.onClose(() => fail(new TransferError('lost')));
    const offFrame = pipe.onFrame((bytes) => {
      if (token) {
        if (forward) forward(bytes);
        else early.push(bytes);
        return;
      }
      let frame;
      try {
        frame = decodeDirectFrame(bytes);
      } catch {
        fail(new TransferError('invalid', undefined, 'malformed frame'));
        return;
      }
      if (frame.frame.case !== 'hello') {
        fail(new TransferError('invalid', undefined, 'expected hello'));
        return;
      }
      token = frame.frame.value.token;
      clearTimeout(timer);
      offClose();
      resolve({ token, pipe: replaying });
    });

    const replaying: Pipe = {
      get bufferedAmount() {
        return pipe.bufferedAmount;
      },
      get closed() {
        return pipe.closed;
      },
      send: (frame) => pipe.send(frame),
      drained: (bytes) => pipe.drained(bytes),
      onClose: (listener) => pipe.onClose(listener),
      close: () => pipe.close(),
      onFrame(listener) {
        forward = listener;
        // The queued frames reach it after the caller finished subscribing.
        queueMicrotask(() => {
          for (const frame of early.splice(0)) listener(frame);
        });
        return () => {
          if (forward === listener) forward = undefined;
        };
      },
    };

    function fail(error: TransferError) {
      clearTimeout(timer);
      offClose();
      offFrame();
      reject(error);
    }
  });
}

/** One file one receiving device may pull from this phone's group. */
export interface NearbyOffer {
  token: Uint8Array;
  attachmentId: string;
  /** The receiving device (for progress and the offer store). */
  deviceId: string;
  expiresAt: number;
  source: () => FileSource | Promise<FileSource>;
}

export interface NearbyServeEvent {
  attachmentId: string;
  deviceId: string;
  state: 'transferring' | 'done' | 'failed';
  sentBytes: number;
  total: number;
  error?: TransferError;
}

export interface NearbyShareHostOptions {
  /** Pulls served at once (ADR 0056 §5); more are refused as BUSY. */
  maxActive?: number;
  /** BUSY's wait. */
  retryAfterMs?: number;
  now?: () => number;
  onEvent?: (event: NearbyServeEvent) => void;
}

/**
 * The sender's side of the group: each accepted socket must open with a live offer's token,
 * then is served like any pull. Nothing else is answered.
 */
export class NearbyShareHost {
  readonly #offers = new Map<string, NearbyOffer>();
  readonly #pipes = new Set<Pipe>();
  #active = 0;

  constructor(private readonly options: NearbyShareHostOptions = {}) {}

  /** Offers that can still be pulled. */
  get size(): number {
    return this.#offers.size;
  }

  /** Pulls running now. */
  get active(): number {
    return this.#active;
  }

  add(offer: NearbyOffer): void {
    this.#offers.set(key(offer.token), { ...offer });
  }

  /** Whether this device holds a token for this file that still works. */
  offering(attachmentId: string, deviceId: string): boolean {
    const now = (this.options.now ?? Date.now)();
    for (const offer of this.#offers.values()) {
      if (
        offer.attachmentId === attachmentId &&
        offer.deviceId === deviceId &&
        offer.expiresAt > now
      ) {
        return true;
      }
    }
    return false;
  }

  /** A pull of this offer moved: its token works until `expiresAt` at least. */
  renew(attachmentId: string, deviceId: string, expiresAt: number): void {
    for (const offer of this.#offers.values()) {
      if (offer.attachmentId === attachmentId && offer.deviceId === deviceId) {
        offer.expiresAt = Math.max(offer.expiresAt, expiresAt);
      }
    }
  }

  /** Stop sharing (or the receiver has it): its token stops working. */
  remove(attachmentId: string, deviceId?: string): void {
    for (const [k, offer] of this.#offers) {
      if (offer.attachmentId === attachmentId && (!deviceId || offer.deviceId === deviceId)) {
        this.#offers.delete(k);
      }
    }
  }

  /** Closes every socket and forgets every offer (the group closed). */
  close(): void {
    this.#offers.clear();
    for (const pipe of [...this.#pipes]) pipe.close();
  }

  /** Serves one accepted socket until its pull ends. Never throws. */
  async accept(raw: Pipe): Promise<void> {
    this.#pipes.add(raw);
    try {
      let hello;
      try {
        hello = await readHello(raw);
      } catch {
        return;
      }
      const offer = this.#find(hello.token);
      if (!offer) {
        await this.#refuse(hello.pipe, 'not_allowed');
        return;
      }
      if (this.#active >= (this.options.maxActive ?? DIRECT_MAX_UPLOADS)) {
        // The receiver waits and joins again; the reason travels as `busy`.
        await this.#refuse(hello.pipe, 'busy');
        return;
      }
      this.#active++;
      try {
        await this.#serve(hello.pipe, offer);
      } finally {
        this.#active--;
      }
    } finally {
      this.#pipes.delete(raw);
      raw.close();
    }
  }

  #find(token: Uint8Array): NearbyOffer | undefined {
    if (token.length !== NEARBY_TOKEN_BYTES) return undefined;
    const now = (this.options.now ?? Date.now)();
    let found: NearbyOffer | undefined;
    for (const offer of this.#offers.values()) {
      if (bytesEqual(offer.token, token) && offer.expiresAt > now) found = offer;
    }
    return found;
  }

  async #refuse(pipe: Pipe, reason: FileTransferReason): Promise<void> {
    sendStop(pipe, reason);
    await closedWithin(pipe, 2_000);
  }

  async #serve(pipe: Pipe, offer: NearbyOffer): Promise<void> {
    const emit = (event: Omit<NearbyServeEvent, 'attachmentId' | 'deviceId'>) =>
      this.options.onEvent?.({
        attachmentId: offer.attachmentId,
        deviceId: offer.deviceId,
        ...event,
      });
    let source: FileSource;
    try {
      source = await offer.source();
    } catch {
      await this.#refuse(pipe, 'file_changed');
      emit({
        state: 'failed',
        sentBytes: 0,
        total: 0,
        error: new TransferError('refused', 'file_changed'),
      });
      return;
    }
    const total = source.ciphertextSize;
    emit({ state: 'transferring', sentBytes: 0, total });
    try {
      await serveFile(pipe, {
        attachmentId: offer.attachmentId,
        source,
        onProgress: (sentBytes) => emit({ state: 'transferring', sentBytes, total }),
      });
      emit({ state: 'done', sentBytes: total, total });
      // The receiver has it: its token is spent.
      this.remove(offer.attachmentId, offer.deviceId);
    } catch (error) {
      emit({
        state: 'failed',
        sentBytes: 0,
        total,
        error: error instanceof TransferError ? error : new TransferError('lost'),
      });
    }
  }
}

/** The receiver's side: hello, then the usual pull. The caller closes the pipe. */
export async function pullNearby(
  pipe: Pipe,
  token: Uint8Array,
  options: FetchOptions,
): Promise<void> {
  sendHello(pipe, token);
  await fetchFile(pipe, options);
}

const key = (token: Uint8Array) =>
  Array.from(token, (b) => b.toString(16).padStart(2, '0')).join('');
