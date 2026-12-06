/**
 * `DirectTransfers` (ADR 0056): one per device. It answers pulls for the files this device
 * offers and pulls files other devices offer, over WebRTC data channels signaled through the
 * engine's E2EE ephemeral channel.
 *
 * - Requester: REQUEST (with its offer) → ANSWER or REFUSE → ICE both ways → the channel
 *   opens → `fetchFile`. A connection that drops mid-file resumes by itself (three times,
 *   2 s, 5 s, 15 s); a BUSY source is asked again after the time it names.
 * - Source: checks the offer (exists, not stopped or expired, the device allowed), caps
 *   uploads at three, answers, and serves with `serveFile`. A relayed pull of a file of
 *   100 MB or more is stopped (`too_big_for_relay`); its ICE never gets TURN anyway.
 */
import {
  uuidv7,
  type FileSignalData,
  type FileTransferReason,
  type IncomingFileSignal,
} from '@pingdost/protocol';

import { closedWithin, fetchFile, sendStop, serveFile, storedBytes } from './protocol';
import { DIRECT_MAX_UPLOADS, iceServersFor, relayAllowed } from './route';
import { TransferError, type FileSink, type FileSource, type Pipe, type Sha256 } from './types';
import {
  channelPipe,
  DIRECT_CHANNEL_LABEL,
  type DirectPeer,
  type DirectPlatform,
  type IceCandidate,
} from './webrtc';

export type SignalResult = { ok: true } | { ok: false; code: string; retryable: boolean };

/** The engine's file signaling (`sendFileSignal` / `onFileSignal`), or a tab's proxy to it. */
export interface DirectSignaling {
  send(userId: string, deviceId: string, signal: FileSignalData): Promise<SignalResult>;
  onSignal(listener: (signal: IncomingFileSignal) => void): () => void;
}

/** A file this device serves. */
export interface Offer {
  attachmentId: string;
  messageId: string;
  conversationId: string;
  plaintextSize: number;
  /** Devices that may pull it, fixed when it was sent. */
  allowedDeviceIds: string[];
  /** Devices that confirmed the whole file. */
  doneDeviceIds: string[];
  expiresAt: number;
  /** The sender tapped Stop sharing (or the original went away). */
  stopped: boolean;
}

/** The app's offers (phone: SQLCipher; web: Dexie; sim: memory). */
export interface OfferStore {
  get(attachmentId: string): Promise<Offer | undefined>;
  /** The file's chunks; throws `TransferError('refused', 'file_changed')` if it is gone. */
  source(offer: Offer): Promise<FileSource>;
  markDone(attachmentId: string, deviceId: string): Promise<void>;
}

export interface TransferProgress {
  /** Stable for one download (across resumes) or one served pull. */
  id: string;
  attachmentId: string;
  messageId: string;
  direction: 'down' | 'up';
  peerUserId: string;
  peerDeviceId: string;
  state: 'connecting' | 'transferring' | 'waiting' | 'done' | 'failed';
  /** Ciphertext bytes stored (down) or sent in this pull (up), of `total`. */
  bytes: number;
  total: number;
  bytesPerSecond: number;
  route: 'direct' | 'relay' | undefined;
  error?: TransferError;
}

export interface DownloadInput {
  /** The message's sender (the source device's user). */
  peerUserId: string;
  messageId: string;
  conversationId: string;
  attachmentId: string;
  sourceDeviceId: string;
  plaintextSize: number;
  ciphertextSize: number;
  chunkCount: number;
  chunkHashListSha256: Uint8Array;
  sink: FileSink;
  /**
   * Force relay for this pull; defaults to the manager's `relayOnly`. A file of 100 MB or more
   * then fails at once as `no_route` (a relay may not carry it).
   */
  relayOnly?: boolean;
}

export interface DownloadHandle {
  id: string;
  /** Resolves once the file is stored and verified; rejects with `TransferError`. */
  result: Promise<void>;
  cancel(): void;
}

export interface DirectTransfersOptions {
  self: { userId: string; deviceId: string };
  signaling: DirectSignaling;
  platform: DirectPlatform;
  offers: OfferStore;
  sha256: Sha256;
  now?: () => number;
  maxUploads?: number;
  /** How long a pull may take to connect before `no_route`. */
  connectTimeoutMs?: number;
  /** Waits before each automatic resume after a lost connection. */
  resumeDelaysMs?: number[];
  /** How long a BUSY source asks to wait when it has nothing better to say. */
  busyRetryMs?: number;
  /** Most times a pull waits for a busy source before giving up. */
  busyRetries?: number;
  /**
   * Settings → Calls → Force relay (TURN), read at each connection: pulls and serves go
   * through the relay only, for files under 100 MB. A TURN server refuses to relay to private
   * addresses, so both ends must relay when one does.
   */
  relayOnly?: () => boolean;
  log?: (level: 'info' | 'warn', message: string, fields?: Record<string, unknown>) => void;
}

/** How long the side that sent the last frame waits for the other to hang up. */
const LAST_WORD_MS = 3_000;

const DEFAULTS = {
  maxUploads: DIRECT_MAX_UPLOADS,
  connectTimeoutMs: 20_000,
  resumeDelaysMs: [2_000, 5_000, 15_000],
  busyRetryMs: 15_000,
  busyRetries: 20,
};

/** Bytes per second over the last few seconds. */
class Speedometer {
  #samples: { at: number; bytes: number }[] = [];
  constructor(private readonly now: () => number) {}

  add(bytes: number): number {
    const at = this.now();
    this.#samples.push({ at, bytes });
    this.#samples = this.#samples.filter((s) => at - s.at <= 3_000);
    const first = this.#samples[0]!;
    const span = (at - first.at) / 1_000;
    return span > 0.2 ? Math.max(0, (bytes - first.bytes) / span) : 0;
  }
}

/** One connection attempt's signaling, keyed by its transfer ID. */
interface Session {
  peerUserId: string;
  peerDeviceId: string;
  signal(incoming: FileSignalData): void;
  close(): void;
}

export class DirectTransfers {
  readonly #options: DirectTransfersOptions & typeof DEFAULTS;
  readonly #now: () => number;
  readonly #sessions = new Map<string, Session>();
  readonly #listeners = new Set<(progress: TransferProgress) => void>();
  /** Served pulls now running, by transfer ID, with their attachment. */
  readonly #uploads = new Map<string, { attachmentId: string; abort: AbortController }>();
  readonly #off: () => void;

  constructor(options: DirectTransfersOptions) {
    this.#options = { ...DEFAULTS, ...options };
    this.#now = options.now ?? Date.now;
    this.#off = options.signaling.onSignal((incoming) => this.#onSignal(incoming));
  }

  onProgress(listener: (progress: TransferProgress) => void): () => void {
    this.#listeners.add(listener);
    return () => this.#listeners.delete(listener);
  }

  /** Pulls served right now. */
  get activeUploads(): number {
    return this.#uploads.size;
  }

  /** Stops every pull of `attachmentId` this device is serving (Stop sharing). */
  stopServing(attachmentId: string): void {
    for (const upload of this.#uploads.values()) {
      if (upload.attachmentId === attachmentId) upload.abort.abort();
    }
  }

  dispose(): void {
    this.#off();
    for (const session of [...this.#sessions.values()]) session.close();
    this.#sessions.clear();
    for (const upload of this.#uploads.values()) upload.abort.abort();
  }

  #emit(progress: TransferProgress): void {
    for (const listener of this.#listeners) listener(progress);
  }

  #onSignal({ fromUserId, fromDeviceId, signal }: IncomingFileSignal): void {
    if (signal.type === 'request') {
      if (signal.sourceDeviceId !== this.#options.self.deviceId) return;
      void this.#serve(fromUserId, fromDeviceId, signal).catch((error: unknown) => {
        this.#options.log?.('warn', 'serving a pull failed', { error: String(error) });
      });
      return;
    }
    const session = this.#sessions.get(signal.transferId);
    if (!session || session.peerDeviceId !== fromDeviceId) return;
    session.signal(signal);
  }

  /** Sends signals of one session in order (a candidate never overtakes its answer). */
  #sender(peerUserId: string, peerDeviceId: string) {
    let chain: Promise<unknown> = Promise.resolve();
    return (signal: FileSignalData): Promise<SignalResult> => {
      const next = chain.then(() => this.#options.signaling.send(peerUserId, peerDeviceId, signal));
      chain = next.catch(() => undefined);
      return next;
    };
  }

  // Requester

  download(input: DownloadInput): DownloadHandle {
    const id = uuidv7();
    const abort = new AbortController();
    const speed = new Speedometer(this.#now);
    const progress = (
      state: TransferProgress['state'],
      bytes: number,
      route: TransferProgress['route'],
      error?: TransferError,
    ) =>
      this.#emit({
        id,
        attachmentId: input.attachmentId,
        messageId: input.messageId,
        direction: 'down',
        peerUserId: input.peerUserId,
        peerDeviceId: input.sourceDeviceId,
        state,
        bytes,
        total: input.ciphertextSize,
        bytesPerSecond: state === 'transferring' ? speed.add(bytes) : 0,
        route,
        ...(error ? { error } : {}),
      });

    const run = async (): Promise<void> => {
      const delays = this.#options.resumeDelaysMs;
      let resumes = 0;
      let busy = 0;
      for (;;) {
        if (abort.signal.aborted) throw new TransferError('cancelled');
        const before = await input.sink.have();
        try {
          await this.#attempt(input, abort.signal, progress);
          return;
        } catch (error) {
          // A pull that got further earns a fresh set of resumes (a long file on a shaky link).
          if ((await input.sink.have()) > before) resumes = 0;
          const failure =
            error instanceof TransferError
              ? error
              : new TransferError('lost', undefined, String(error));
          this.#options.log?.('info', 'a pull attempt failed', {
            attachmentId: input.attachmentId,
            code: failure.code,
            reason: failure.reason ?? '',
            detail: failure.message,
          });
          if (abort.signal.aborted || failure.code === 'cancelled')
            throw new TransferError('cancelled');
          let wait: number | undefined;
          if (failure.code === 'refused' && failure.reason === 'busy') {
            if (busy++ < this.#options.busyRetries)
              wait = failure.retryAfterMs ?? this.#options.busyRetryMs;
          } else if (failure.code === 'lost' && resumes < delays.length) {
            wait = delays[resumes++];
          }
          if (wait === undefined) throw failure;
          progress(
            'waiting',
            storedBytes(await input.sink.have(), input.ciphertextSize),
            undefined,
          );
          await delay(wait, abort.signal);
        }
      }
    };

    const result = run().then(
      () => progress('done', input.ciphertextSize, undefined),
      (error: unknown) => {
        const failure = error instanceof TransferError ? error : new TransferError('lost');
        progress('failed', 0, undefined, failure);
        throw failure;
      },
    );
    result.catch(() => undefined);
    return { id, result, cancel: () => abort.abort() };
  }

  /** One pull: connect, then fetch from the first chunk the sink lacks. */
  async #attempt(
    input: DownloadInput,
    signal: AbortSignal,
    progress: (
      state: TransferProgress['state'],
      bytes: number,
      route: TransferProgress['route'],
    ) => void,
  ): Promise<void> {
    const { self, platform } = this.#options;
    const transferId = uuidv7();
    const relay = relayAllowed(input.plaintextSize);
    const relayOnly = input.relayOnly ?? this.#options.relayOnly?.() ?? false;
    if (relayOnly && !relay) throw new TransferError('no_route');
    progress('connecting', storedBytes(await input.sink.have(), input.ciphertextSize), undefined);

    const base: Omit<FileSignalData, 'type'> = {
      transferId,
      messageId: input.messageId,
      conversationId: input.conversationId,
      attachmentId: input.attachmentId,
      requesterDeviceId: self.deviceId,
      sourceDeviceId: input.sourceDeviceId,
    };
    const send = this.#sender(input.peerUserId, input.sourceDeviceId);
    const servers = iceServersFor(await platform.iceServers(), input.plaintextSize);

    let peer: DirectPeer | undefined;
    let pipe: (Pipe & { opened: Promise<void> }) | undefined;
    let remoteSet = false;
    const pendingRemote: IceCandidate[] = [];
    const localCandidates: string[] = [];
    let requestSent = false;
    let connected = false;
    /** The first refusal, close or failure: it wins over what it caused (a closed pipe). */
    let failure: TransferError | undefined;
    let rejectFailed: (error: TransferError) => void = () => undefined;
    const failed = new Promise<never>((_, reject) => {
      rejectFailed = reject;
    });
    failed.catch(() => undefined);
    const failConnect = (error: TransferError) => {
      failure ??= error;
      rejectFailed(failure);
    };
    let answered: () => void = () => undefined;
    const answer = new Promise<void>((resolve) => {
      answered = resolve;
    });

    const flushCandidates = () => {
      if (!requestSent || localCandidates.length === 0) return;
      void send({ ...base, type: 'ice', candidates: localCandidates.splice(0) });
    };

    const session: Session = {
      peerUserId: input.peerUserId,
      peerDeviceId: input.sourceDeviceId,
      signal: (incoming) => {
        switch (incoming.type) {
          case 'answer':
            if (!peer || remoteSet || !incoming.sdp) return;
            void peer
              .setRemoteDescription({ type: 'answer', sdp: incoming.sdp })
              .then(async () => {
                remoteSet = true;
                for (const c of pendingRemote.splice(0))
                  await peer?.addIceCandidate(c).catch(() => undefined);
                answered();
              })
              .catch(() => failConnect(new TransferError('no_route')));
            return;
          case 'ice':
            for (const json of incoming.candidates ?? []) {
              const candidate = parseCandidate(json);
              if (!candidate) continue;
              if (remoteSet) void peer?.addIceCandidate(candidate).catch(() => undefined);
              else pendingRemote.push(candidate);
            }
            return;
          case 'refuse': {
            const error = new TransferError('refused', incoming.reason ?? 'failed');
            if (incoming.retryAfterMs) error.retryAfterMs = incoming.retryAfterMs;
            failConnect(error);
            pipe?.close();
            return;
          }
          case 'close':
            failConnect(
              incoming.reason === 'cancelled'
                ? new TransferError('refused', 'stopped')
                : new TransferError('lost'),
            );
            pipe?.close();
            return;
          default:
        }
      },
      close: () => {
        failConnect(new TransferError('cancelled'));
        pipe?.close();
      },
    };
    this.#sessions.set(transferId, session);

    let timer: ReturnType<typeof setTimeout> | undefined;
    const onAbort = () => session.close();
    signal.addEventListener('abort', onAbort);
    try {
      peer = await platform.createPeer(
        { iceServers: servers, relayOnly },
        {
          onIceCandidate: (candidate) => {
            if (!candidate?.candidate) return;
            localCandidates.push(JSON.stringify(candidate));
            flushCandidates();
          },
          onConnectionState: (state) => {
            // Before the channel opened: no path. After: a lost connection, which resumes.
            if (state === 'failed' && !connected) failConnect(new TransferError('no_route'));
            if (state === 'failed' || state === 'disconnected' || state === 'closed') pipe?.close();
          },
          onChannel: () => undefined,
        },
      );
      pipe = channelPipe(peer.createChannel(DIRECT_CHANNEL_LABEL));
      const offer = await peer.createOffer();
      await peer.setLocalDescription(offer);
      const sent = await send({ ...base, type: 'request', sdp: offer.sdp ?? '' });
      if (!sent.ok) {
        throw sent.code === 'RECIPIENT_OFFLINE'
          ? new TransferError('source_offline')
          : new TransferError(
              'no_route',
              undefined,
              `no_route: the request was not sent (${sent.code})`,
            );
      }
      requestSent = true;
      flushCandidates();

      const timeout = new Promise<never>((_, reject) => {
        timer = setTimeout(
          () => reject(new TransferError('no_route')),
          this.#options.connectTimeoutMs,
        );
      });
      timeout.catch(() => undefined);
      await Promise.race([answer, failed, timeout]);
      await Promise.race([pipe.opened, failed, timeout]);
      clearTimeout(timer);
      connected = true;
      const route = await peer.route().catch(() => undefined);
      if (route === 'relay' && !relay) throw new TransferError('no_route');

      await fetchFile(pipe, {
        attachmentId: input.attachmentId,
        chunkCount: input.chunkCount,
        ciphertextSize: input.ciphertextSize,
        chunkHashListSha256: input.chunkHashListSha256,
        sink: input.sink,
        sha256: this.#options.sha256,
        signal,
        onProgress: (bytes) => progress('transferring', bytes, route),
      });
      // `done` was the last word: the source hangs up once it has it.
      await closedWithin(pipe, LAST_WORD_MS);
    } catch (error) {
      if (signal.aborted) {
        void send({ ...base, type: 'close', reason: 'cancelled' });
        throw new TransferError('cancelled');
      }
      // A `stop` this side sent (a bad chunk) may still be in flight.
      if (pipe && error instanceof TransferError && error.code === 'invalid') {
        await closedWithin(pipe, LAST_WORD_MS);
      }
      // A refusal (or the source's close) explains the closed pipe it caused.
      throw failure && failure.code !== 'cancelled' ? failure : error;
    } finally {
      clearTimeout(timer);
      signal.removeEventListener('abort', onAbort);
      this.#sessions.delete(transferId);
      pipe?.close();
      peer?.close();
    }
  }

  // Source

  async #serve(peerUserId: string, peerDeviceId: string, request: FileSignalData): Promise<void> {
    const { offers, platform } = this.#options;
    const send = this.#sender(peerUserId, peerDeviceId);
    const base: Omit<FileSignalData, 'type'> = {
      transferId: request.transferId,
      messageId: request.messageId,
      conversationId: request.conversationId,
      attachmentId: request.attachmentId,
      requesterDeviceId: peerDeviceId,
      sourceDeviceId: this.#options.self.deviceId,
    };
    const refuse = (reason: FileTransferReason, retryAfterMs?: number) =>
      send({ ...base, type: 'refuse', reason, ...(retryAfterMs ? { retryAfterMs } : {}) });

    if (this.#sessions.has(request.transferId) || !request.sdp) return;
    const offer = await offers.get(request.attachmentId);
    if (
      !offer ||
      offer.messageId !== request.messageId ||
      offer.conversationId !== request.conversationId
    ) {
      await refuse('not_found');
      return;
    }
    if (offer.stopped || offer.expiresAt <= this.#now()) {
      await refuse('stopped');
      return;
    }
    if (!offer.allowedDeviceIds.includes(peerDeviceId)) {
      await refuse('not_allowed');
      return;
    }
    // Force relay on this device: a file a relay may not carry is not served (a direct path
    // would show this device's address, which the setting hides).
    const relayOnly = this.#options.relayOnly?.() ?? false;
    if (relayOnly && !relayAllowed(offer.plaintextSize)) {
      await refuse('too_big_for_relay');
      return;
    }
    if (this.#uploads.size >= this.#options.maxUploads) {
      await refuse('busy', this.#options.busyRetryMs);
      return;
    }

    const abort = new AbortController();
    this.#uploads.set(request.transferId, { attachmentId: offer.attachmentId, abort });
    const id = request.transferId;
    const speed = new Speedometer(this.#now);
    let source: FileSource | undefined;
    const progress = (
      state: TransferProgress['state'],
      bytes: number,
      route: TransferProgress['route'],
      error?: TransferError,
    ) =>
      this.#emit({
        id,
        attachmentId: offer.attachmentId,
        messageId: offer.messageId,
        direction: 'up',
        peerUserId,
        peerDeviceId,
        state,
        bytes,
        total: source?.ciphertextSize ?? 0,
        bytesPerSecond: state === 'transferring' ? speed.add(bytes) : 0,
        route,
        ...(error ? { error } : {}),
      });

    let peer: DirectPeer | undefined;
    let pipe: (Pipe & { opened: Promise<void> }) | undefined;
    let remoteSet = false;
    const pendingRemote: IceCandidate[] = [];
    const localCandidates: string[] = [];
    let answerSent = false;
    let gotChannel: (pipe: Pipe & { opened: Promise<void> }) => void = () => undefined;
    let failed: (error: TransferError) => void = () => undefined;
    const channel = new Promise<Pipe & { opened: Promise<void> }>((resolve, reject) => {
      gotChannel = resolve;
      failed = reject;
    });
    channel.catch(() => undefined);
    const flushCandidates = () => {
      if (!answerSent || localCandidates.length === 0) return;
      void send({ ...base, type: 'ice', candidates: localCandidates.splice(0) });
    };
    this.#sessions.set(request.transferId, {
      peerUserId,
      peerDeviceId,
      signal: (incoming) => {
        if (incoming.type === 'ice') {
          for (const json of incoming.candidates ?? []) {
            const candidate = parseCandidate(json);
            if (!candidate) continue;
            if (remoteSet) void peer?.addIceCandidate(candidate).catch(() => undefined);
            else pendingRemote.push(candidate);
          }
        } else if (incoming.type === 'close') {
          abort.abort();
          failed(new TransferError('cancelled'));
          pipe?.close();
        }
      },
      close: () => {
        abort.abort();
        failed(new TransferError('cancelled'));
        pipe?.close();
      },
    });

    let timer: ReturnType<typeof setTimeout> | undefined;
    try {
      progress('connecting', 0, undefined);
      source = await offers.source(offer);
      peer = await platform.createPeer(
        {
          iceServers: iceServersFor(await platform.iceServers(), offer.plaintextSize),
          relayOnly,
        },
        {
          onIceCandidate: (candidate) => {
            if (!candidate?.candidate) return;
            localCandidates.push(JSON.stringify(candidate));
            flushCandidates();
          },
          onConnectionState: (state) => {
            if (state === 'failed') failed(new TransferError('no_route'));
            if (state === 'disconnected' || state === 'closed') pipe?.close();
          },
          onChannel: (dataChannel) => {
            pipe = channelPipe(dataChannel);
            gotChannel(pipe);
          },
        },
      );
      await peer.setRemoteDescription({ type: 'offer', sdp: request.sdp });
      remoteSet = true;
      for (const c of pendingRemote.splice(0)) await peer.addIceCandidate(c).catch(() => undefined);
      const answer = await peer.createAnswer();
      await peer.setLocalDescription(answer);
      const sent = await send({ ...base, type: 'answer', sdp: answer.sdp ?? '' });
      if (!sent.ok) {
        throw new TransferError('lost', undefined, `lost: the answer was not sent (${sent.code})`);
      }
      answerSent = true;
      flushCandidates();

      const timeout = new Promise<never>((_, reject) => {
        timer = setTimeout(
          () => reject(new TransferError('no_route')),
          this.#options.connectTimeoutMs,
        );
      });
      timeout.catch(() => undefined);
      const opened = await Promise.race([channel, timeout]);
      await Promise.race([opened.opened, timeout]);
      clearTimeout(timer);
      const route = await peer.route().catch(() => undefined);
      if (route === 'relay' && !relayAllowed(offer.plaintextSize)) {
        sendStop(opened, 'too_big_for_relay');
        throw new TransferError('refused', 'too_big_for_relay');
      }
      await serveFile(opened, {
        attachmentId: offer.attachmentId,
        source,
        signal: abort.signal,
        onProgress: (bytes) => progress('transferring', bytes, route),
      });
      await offers.markDone(offer.attachmentId, peerDeviceId);
      progress('done', source.ciphertextSize, route);
    } catch (error) {
      const failure =
        error instanceof TransferError
          ? error
          : new TransferError('lost', undefined, String(error));
      // The offer store refused before any channel (the original went away, or a browser can't
      // read it until the user allows it again: BUSY with a retry time).
      if (failure.code === 'refused' && failure.reason && !pipe) {
        await refuse(failure.reason, failure.retryAfterMs);
      }
      // A `stop` may still be in flight: let the requester read it and hang up.
      if (pipe) await closedWithin(pipe, LAST_WORD_MS);
      progress('failed', 0, undefined, failure);
    } finally {
      clearTimeout(timer);
      this.#uploads.delete(request.transferId);
      this.#sessions.delete(request.transferId);
      pipe?.close();
      peer?.close();
    }
  }
}

function parseCandidate(json: string): IceCandidate | undefined {
  try {
    const value = JSON.parse(json) as unknown;
    if (typeof value !== 'object' || value === null) return undefined;
    const c = value as Record<string, unknown>;
    if (typeof c.candidate !== 'string') return undefined;
    return {
      candidate: c.candidate,
      sdpMid: typeof c.sdpMid === 'string' ? c.sdpMid : null,
      sdpMLineIndex: typeof c.sdpMLineIndex === 'number' ? c.sdpMLineIndex : null,
      ...(typeof c.usernameFragment === 'string' ? { usernameFragment: c.usernameFragment } : {}),
    };
  } catch {
    return undefined;
  }
}

function delay(ms: number, signal: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    if (signal.aborted) {
      reject(new TransferError('cancelled'));
      return;
    }
    const timer = setTimeout(() => {
      signal.removeEventListener('abort', onAbort);
      resolve();
    }, ms);
    const onAbort = () => {
      clearTimeout(timer);
      reject(new TransferError('cancelled'));
    };
    signal.addEventListener('abort', onAbort, { once: true });
  });
}
