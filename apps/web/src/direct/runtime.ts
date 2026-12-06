// Direct files in this browser (ADR 0056, Phase 51), run in the leader tab next to the engine
// (ADR 0020): the shared `DirectTransfers` on the browser's data channels, signaled through
// the engine. It
// - serves the files this browser offers: from the attachment cache (under 100 MB), or from
//   the picked original re-encrypted chunk by chunk (100 MB and up, no copy). The original is
//   the `File` the tab holds; on Chrome/Edge also a stored handle, readable after a reload once
//   the user allows it again. Other browsers stop sharing a big file when the tab closes.
// - pulls incoming direct files: under 100 MB into the cache, 100 MB and up into OPFS segments,
//   resuming from the chunks already stored, after a storage-estimate check;
// - keeps live progress for the bubbles and the Transfers page, announced to every tab;
// - asks offline senders again every minute, when the connection comes back and when the
//   sender shows online.
import { ciphertextSizeFor, verifyStream, type EncryptedAttachment } from '@pingdost/attachments';
import { directFailureOf, type DirectFailure } from '@pingdost/chat-core';
import type { CryptoProvider } from '@pingdost/crypto/core';
import {
  ciphertextSource,
  DIRECT_OFFER_TTL_MS,
  DIRECT_ONLY_BYTES,
  DirectTransfers,
  plaintextSource,
  TransferError,
  type DirectPlatform,
  type OfferStore,
  type Recipient,
  type TransferProgress,
} from '@pingdost/file-transfer';
import {
  attachmentDecryptInput,
  type AttachmentInfo,
  type MessageEngine,
  type MessageRecord,
} from '@pingdost/message-engine';
import { fromBase64 } from '@pingdost/protocol';
import type { FileCache, SealedRecords } from '@pingdost/web-store';

import type { BigFileStore } from './big-store';
import { readPermission } from './fs-access';
import { fileHandles } from './handles';
import { offerLive, WebOfferRepo, type WebOffer } from './offers';
import { CacheSink, SegmentSink } from './sinks';

/** One incoming direct file, as the bubble and the Transfers page see it. */
export interface DirectDown {
  attachmentId: string;
  messageId: string;
  conversationId: string;
  role: 'file' | 'thumbnail';
  peerUserId: string;
  state: 'queued' | 'connecting' | 'transferring' | 'waiting' | 'paused' | 'failed' | 'done';
  failure?: DirectFailure;
  /** Ciphertext bytes held, of `total`. */
  bytes: number;
  total: number;
  bytesPerSecond: number;
  route?: 'direct' | 'relay';
  plaintextSize: number;
  fileName: string | null;
  mimeType: string;
  /** Kept in OPFS and saved rather than opened (100 MB and up). */
  big: boolean;
  createdAt: number;
}

/** One file this browser shares. */
export interface DirectUp {
  attachmentId: string;
  messageId: string;
  conversationId: string;
  role: 'file' | 'thumbnail';
  fileName: string | null;
  plaintextSize: number;
  allowed: number;
  done: number;
  stopped: boolean;
  expiresAt: number;
  fileChanged: boolean;
  /** Chrome/Edge after a reload: the user must allow access to the original again. */
  needsAccess: boolean;
  /** Pulls running now, summed. */
  active?: { count: number; bytes: number; total: number; bytesPerSecond: number };
  createdAt: number;
}

export interface DirectSnapshot {
  down: DirectDown[];
  up: DirectUp[];
}

/** What is stored about a wanted download (sealed), without its live progress. */
interface DownEntry {
  attachmentId: string;
  messageId: string;
  conversationId: string;
  role: 'file' | 'thumbnail';
  peerUserId: string;
  state: 'queued' | 'paused' | 'failed' | 'done';
  failure?: DirectFailure;
  /** Bytes held when it stopped (the bar of a paused or failed file). */
  held: number;
  total: number;
  plaintextSize: number;
  fileName: string | null;
  mimeType: string;
  createdAt: number;
}

export interface ShareInput {
  message: MessageRecord;
  info: AttachmentInfo;
  role: 'file' | 'thumbnail';
  chunkHashes: Uint8Array;
  allowed: Recipient[];
  /** The original (100 MB and up); absent: the cache holds the ciphertext. */
  file?: File;
  handle?: FileSystemFileHandle;
}

export interface WebDirectOptions {
  engine: Pick<MessageEngine, 'getMessage' | 'sendFileSignal' | 'onFileSignal'>;
  provider: CryptoProvider;
  self: { userId: string; deviceId: string };
  records: () => Promise<SealedRecords>;
  cache: () => FileCache;
  big: BigFileStore;
  platform: DirectPlatform;
  /** Settings → Calls → Force relay. */
  relayOnly: () => boolean;
  announce: (snapshot: DirectSnapshot) => void;
  /** `navigator.storage.estimate()`; undefined where the browser can't say. */
  estimate?: () => Promise<{ quota?: number; usage?: number } | undefined>;
  now?: () => number;
  /** Pulls of this many ms or more between announcements (tests: 0). */
  announceMs?: number;
  /** Files of this size and up go to OPFS and are saved (default 100 MB; tests: smaller). */
  bigBytes?: number;
  /** Dev logging; fields are IDs, sizes and codes only (never keys or bytes). */
  log?: (level: 'info' | 'warn', message: string, fields?: Record<string, unknown>) => void;
}

const DOWNLOADS = 'direct-downloads';
/** Downloads at once; previews have their own lane so they never wait. */
const SLOTS = { file: 2, thumbnail: 4 } as const;
/** Room kept free beyond a big file. */
const SPACE_MARGIN_BYTES = 200 * 1_048_576;
/** How long a refused pull waits while the sender's tab has no access to the original. */
const ACCESS_RETRY_MS = 60_000;
/** Finished downloads kept in the list (the Transfers page). */
const KEEP_DONE = 100;
/** Failed downloads are asked again for this long after their message. */
const RETRY_FOR_MS = 7 * 86_400_000;

interface Running {
  role: 'file' | 'thumbnail';
  stop: 'pause' | 'cancel' | undefined;
  cancel: () => void;
  settled: Promise<void>;
}

interface Waiter {
  resolve: () => void;
  reject: (error: Error) => void;
}

/** Kept in OPFS and saved rather than opened (`bigBytes`: tests use a small line). */
export function isBig(
  info: Pick<AttachmentInfo, 'plaintextSize'>,
  role: 'file' | 'thumbnail',
  bigBytes: number = DIRECT_ONLY_BYTES,
): boolean {
  return role === 'file' && info.plaintextSize >= bigBytes;
}

function infoIn(message: MessageRecord | undefined, attachmentId: string): AttachmentInfo | null {
  const info = message?.attachment ?? null;
  if (!info) return null;
  if (info.attachmentId === attachmentId) return info;
  return info.thumbnail?.attachmentId === attachmentId ? info.thumbnail : null;
}

export class WebDirect {
  readonly transfers: DirectTransfers;
  readonly offers: WebOfferRepo;
  readonly #o: WebDirectOptions;
  readonly #now: () => number;
  #entries: DownEntry[] = [];
  #offerList: WebOffer[] = [];
  readonly #live = new Map<string, TransferProgress>();
  readonly #up = new Map<string, TransferProgress>();
  readonly #running = new Map<string, Running>();
  readonly #waiters = new Map<string, Waiter[]>();
  /** Originals held by this tab (big files sent from here). */
  readonly #files = new Map<string, File>();
  readonly #fileChanged = new Set<string>();
  readonly #needsAccess = new Set<string>();
  #loaded: Promise<void> | undefined;
  #timer: ReturnType<typeof setTimeout> | undefined;
  #lastAnnounce = 0;
  #stopped = false;
  #save: Promise<unknown> = Promise.resolve();
  readonly #offProgress: () => void;

  constructor(options: WebDirectOptions) {
    this.#o = options;
    this.#now = options.now ?? Date.now;
    this.offers = new WebOfferRepo(options.records);
    this.transfers = new DirectTransfers({
      self: options.self,
      signaling: {
        send: (userId, deviceId, signal) => options.engine.sendFileSignal(userId, deviceId, signal),
        onSignal: (listener) => options.engine.onFileSignal(listener),
      },
      platform: options.platform,
      offers: this.#offerStore(),
      sha256: (data) => options.provider.sha256(data),
      relayOnly: options.relayOnly,
      now: this.#now,
      ...(options.log ? { log: options.log } : {}),
    });
    this.#offProgress = this.transfers.onProgress((p) => this.#onProgress(p));
  }

  /** Loads the stored lists, drops offers of deleted messages and starts queued downloads. */
  start(): Promise<void> {
    this.#loaded ??= (async () => {
      this.#entries = (await (await this.#o.records()).get<DownEntry[]>(DOWNLOADS)) ?? [];
      this.#offerList = await this.offers.all();
      await this.collect();
      this.#announce(true);
      this.#kick();
    })();
    return this.#loaded;
  }

  stop(): void {
    this.#stopped = true;
    clearTimeout(this.#timer);
    this.#offProgress();
    for (const job of this.#running.values()) {
      job.stop = 'pause';
      job.cancel();
    }
    this.transfers.dispose();
  }

  // Snapshot and announcements

  snapshot(): DirectSnapshot {
    const now = this.#now();
    const down = this.#entries.map((e): DirectDown => {
      const live = this.#live.get(e.attachmentId);
      const running = this.#running.has(e.attachmentId);
      const state: DirectDown['state'] =
        e.state === 'queued'
          ? running && live && live.state !== 'done' && live.state !== 'failed'
            ? live.state
            : running
              ? 'connecting'
              : 'queued'
          : e.state;
      return {
        attachmentId: e.attachmentId,
        messageId: e.messageId,
        conversationId: e.conversationId,
        role: e.role,
        peerUserId: e.peerUserId,
        state,
        ...(e.failure ? { failure: e.failure } : {}),
        bytes: e.state === 'done' ? e.total : (live?.bytes ?? e.held),
        total: e.total,
        bytesPerSecond: live?.state === 'transferring' ? live.bytesPerSecond : 0,
        ...(live?.route ? { route: live.route } : {}),
        plaintextSize: e.plaintextSize,
        fileName: e.fileName,
        mimeType: e.mimeType,
        big: isBig(e, e.role, this.#o.bigBytes),
        createdAt: e.createdAt,
      };
    });
    const up = this.#offerList.map((o): DirectUp => {
      const pulls = [...this.#up.values()].filter(
        (p) => p.attachmentId === o.attachmentId && p.state !== 'done' && p.state !== 'failed',
      );
      return {
        attachmentId: o.attachmentId,
        messageId: o.messageId,
        conversationId: o.conversationId,
        role: o.role,
        fileName: o.fileName,
        plaintextSize: o.plaintextSize,
        allowed: o.allowedDeviceIds.length,
        done: o.doneDeviceIds.filter((id) => o.allowedDeviceIds.includes(id)).length,
        stopped: o.stopped,
        expiresAt: o.expiresAt,
        fileChanged: this.#fileChanged.has(o.attachmentId),
        needsAccess:
          this.#needsAccess.has(o.attachmentId) &&
          offerLive(o, now) &&
          !this.#files.has(o.attachmentId),
        ...(pulls.length > 0
          ? {
              active: {
                count: pulls.length,
                bytes: pulls.reduce((sum, p) => sum + p.bytes, 0),
                total: pulls.reduce((sum, p) => sum + p.total, 0),
                bytesPerSecond: pulls.reduce((sum, p) => sum + p.bytesPerSecond, 0),
              },
            }
          : {}),
        createdAt: o.createdAt,
      };
    });
    return { down, up };
  }

  #announce(now = false): void {
    if (this.#stopped) return;
    const wait = (this.#o.announceMs ?? 250) - (this.#now() - this.#lastAnnounce);
    if (now || wait <= 0) {
      clearTimeout(this.#timer);
      this.#timer = undefined;
      this.#lastAnnounce = this.#now();
      this.#o.announce(this.snapshot());
      return;
    }
    this.#timer ??= setTimeout(() => {
      this.#timer = undefined;
      this.#announce(true);
    }, wait);
  }

  #onProgress(p: TransferProgress): void {
    if (p.direction === 'down') {
      const before = this.#live.get(p.attachmentId)?.state;
      if (p.state === 'done' || p.state === 'failed') this.#live.delete(p.attachmentId);
      else this.#live.set(p.attachmentId, p);
      this.#announce(before !== p.state);
      return;
    }
    if (p.state === 'done' || p.state === 'failed') this.#up.delete(p.id);
    else this.#up.set(p.id, p);
    if (p.state === 'failed' && p.error?.reason === 'file_changed') {
      this.#fileChanged.add(p.attachmentId);
    }
    this.#announce(p.state !== 'transferring');
  }

  // Downloads

  #persist(): Promise<void> {
    const entries = this.#entries;
    const next = this.#save.then(async () => (await this.#o.records()).put(DOWNLOADS, entries));
    this.#save = next.catch(() => undefined);
    return next;
  }

  #entry(attachmentId: string): DownEntry | undefined {
    return this.#entries.find((e) => e.attachmentId === attachmentId);
  }

  async #setEntry(attachmentId: string, change: Partial<DownEntry>): Promise<void> {
    this.#entries = this.#entries.map((e) => {
      if (e.attachmentId !== attachmentId) return e;
      const next = { ...e, ...change };
      // Only a failed download keeps its reason.
      if (next.state !== 'failed') delete next.failure;
      return next;
    });
    const done = this.#entries.filter((e) => e.state === 'done');
    if (done.length > KEEP_DONE) {
      const drop = new Set(done.slice(KEEP_DONE).map((e) => e.attachmentId));
      this.#entries = this.#entries.filter((e) => !drop.has(e.attachmentId));
    }
    this.#announce(true);
    await this.#persist();
  }

  #settle(attachmentId: string, error?: Error): void {
    const waiters = this.#waiters.get(attachmentId) ?? [];
    this.#waiters.delete(attachmentId);
    for (const waiter of waiters) {
      if (error) waiter.reject(error);
      else waiter.resolve();
    }
  }

  /**
   * Pulls a message's direct file (or preview) and resolves once it is stored and checked;
   * rejects if it fails, pauses or is cancelled. A paused or failed file starts again.
   */
  async download(message: MessageRecord, info: AttachmentInfo, role: 'file' | 'thumbnail') {
    await this.start();
    const settled = new Promise<void>((resolve, reject) => {
      const list = this.#waiters.get(info.attachmentId) ?? [];
      list.push({ resolve, reject });
      this.#waiters.set(info.attachmentId, list);
    });
    const existing = this.#entry(info.attachmentId);
    if (existing?.state === 'done') {
      const present = isBig(info, role, this.#o.bigBytes)
        ? (await this.#o.big.segments(info.attachmentId)).length > 0
        : await this.#o.cache().isComplete(info.attachmentId);
      if (present) {
        this.#settle(info.attachmentId);
        return settled;
      }
    }
    if (!existing) {
      this.#entries = [
        {
          attachmentId: info.attachmentId,
          messageId: message.messageId,
          conversationId: message.conversationId,
          role,
          peerUserId: message.senderUserId,
          state: 'queued',
          held: 0,
          total: info.ciphertextSize,
          plaintextSize: info.plaintextSize,
          fileName: info.fileName ?? null,
          mimeType: info.mimeType,
          createdAt: this.#now(),
        },
        ...this.#entries,
      ];
      this.#announce(true);
      await this.#persist();
    } else if (existing.state !== 'queued') {
      await this.#setEntry(info.attachmentId, { state: 'queued' });
    }
    this.#kick();
    return settled;
  }

  async pause(attachmentId: string): Promise<void> {
    const job = this.#running.get(attachmentId);
    const entry = this.#entry(attachmentId);
    if (!entry || entry.state === 'done') return;
    if (job) {
      job.stop = 'pause';
      job.cancel();
      await job.settled;
    }
    await this.#setEntry(attachmentId, { state: 'paused' });
    this.#settle(attachmentId, new TransferError('cancelled'));
  }

  async resume(attachmentId: string): Promise<void> {
    const entry = this.#entry(attachmentId);
    if (!entry || entry.state === 'done' || entry.state === 'queued') return;
    await this.#setEntry(attachmentId, { state: 'queued' });
    this.#kick();
  }

  /** Stops it and drops what was stored. */
  async cancel(attachmentId: string): Promise<void> {
    const job = this.#running.get(attachmentId);
    if (job) {
      job.stop = 'cancel';
      job.cancel();
      await job.settled;
    }
    const entry = this.#entry(attachmentId);
    if (!entry) return;
    await this.#dropCopy(entry);
    this.#entries = this.#entries.filter((e) => e.attachmentId !== attachmentId);
    this.#live.delete(attachmentId);
    this.#announce(true);
    await this.#persist();
    this.#settle(attachmentId, new TransferError('cancelled'));
  }

  async #dropCopy(entry: DownEntry): Promise<void> {
    if (isBig(entry, entry.role, this.#o.bigBytes)) await this.#o.big.delete(entry.attachmentId);
    else await this.#o.cache().delete([entry.attachmentId]);
  }

  /** Failed downloads with these failures (from `peerUserId`, if given) start again. */
  async retryFailures(failures: readonly DirectFailure[], peerUserId?: string): Promise<void> {
    await this.start();
    const since = this.#now() - RETRY_FOR_MS;
    const again = this.#entries.filter(
      (e) =>
        e.state === 'failed' &&
        e.failure !== undefined &&
        failures.includes(e.failure) &&
        e.createdAt >= since &&
        (peerUserId === undefined || e.peerUserId === peerUserId),
    );
    for (const entry of again) await this.#setEntry(entry.attachmentId, { state: 'queued' });
    if (again.length > 0) this.#kick();
  }

  /** Attachment IDs the cache must keep: offers it serves from, and partial downloads. */
  keep(): Set<string> {
    const keep = new Set<string>();
    const now = this.#now();
    for (const o of this.#offerList)
      if (o.source === 'cache' && offerLive(o, now)) keep.add(o.attachmentId);
    for (const e of this.#entries) {
      if (e.state !== 'done' && !isBig(e, e.role, this.#o.bigBytes)) keep.add(e.attachmentId);
    }
    for (const id of this.#running.keys()) keep.add(id);
    return keep;
  }

  #slotFree(role: 'file' | 'thumbnail'): boolean {
    let used = 0;
    for (const job of this.#running.values()) if (job.role === role) used++;
    return used < SLOTS[role];
  }

  #kicking = false;

  #kick(): void {
    if (this.#kicking || this.#stopped) return;
    this.#kicking = true;
    try {
      for (const entry of this.#entries) {
        if (entry.state !== 'queued' || this.#running.has(entry.attachmentId)) continue;
        if (!this.#slotFree(entry.role)) continue;
        const job: Running = {
          role: entry.role,
          stop: undefined,
          cancel: () => undefined,
          settled: Promise.resolve(),
        };
        this.#running.set(entry.attachmentId, job);
        job.settled = this.#run(entry, job)
          .catch(() => this.#fail(entry.attachmentId, 'error'))
          .finally(() => {
            if (this.#running.get(entry.attachmentId) === job) {
              this.#running.delete(entry.attachmentId);
            }
            this.#announce(true);
            this.#kick();
          });
      }
    } finally {
      this.#kicking = false;
    }
  }

  async #fail(attachmentId: string, failure: DirectFailure, held?: number): Promise<void> {
    const entry = this.#entry(attachmentId);
    if (!entry) return;
    await this.#setEntry(attachmentId, {
      state: 'failed',
      failure,
      ...(held !== undefined ? { held } : {}),
    });
    this.#settle(attachmentId, new TransferError('lost', undefined, failure));
  }

  async #held(entry: DownEntry): Promise<number> {
    if (isBig(entry, entry.role, this.#o.bigBytes)) {
      return (await this.#o.big.segments(entry.attachmentId)).reduce((sum, s) => sum + s, 0);
    }
    return this.#o.cache().storedBytes(entry.attachmentId);
  }

  async #run(entry: DownEntry, job: Running): Promise<void> {
    const message = await this.#o.engine.getMessage(entry.messageId);
    const info = infoIn(message, entry.attachmentId);
    if (!message || !info?.sourceDeviceId) {
      // The message was deleted meanwhile.
      this.#entries = this.#entries.filter((e) => e.attachmentId !== entry.attachmentId);
      await this.#persist();
      this.#settle(entry.attachmentId, new TransferError('cancelled'));
      return;
    }
    const big = isBig(info, entry.role, this.#o.bigBytes);
    if (big && !this.#o.big.supported()) {
      await this.#fail(entry.attachmentId, 'unsupported');
      return;
    }
    const have = await this.#held(entry);
    const estimate = await this.#o.estimate?.().catch(() => undefined);
    if (estimate?.quota !== undefined && estimate.usage !== undefined) {
      const need = info.ciphertextSize - have + (big ? SPACE_MARGIN_BYTES : 0);
      if (estimate.quota - estimate.usage < need) {
        await this.#fail(entry.attachmentId, 'no_space', have);
        return;
      }
    }
    if (job.stop) return;

    const cache = this.#o.cache();
    const writer = big ? undefined : await cache.writer(info.attachmentId, info.ciphertextSize);
    const segments = big
      ? new SegmentSink(this.#o.big, info.attachmentId, info.ciphertextSize, info.chunkCount)
      : undefined;
    const sink = segments ?? new CacheSink(writer!, info.ciphertextSize, info.chunkCount);
    const handle = this.transfers.download({
      peerUserId: message.senderUserId,
      messageId: message.messageId,
      conversationId: message.conversationId,
      attachmentId: info.attachmentId,
      sourceDeviceId: info.sourceDeviceId,
      plaintextSize: info.plaintextSize,
      ciphertextSize: info.ciphertextSize,
      chunkCount: info.chunkCount,
      chunkHashListSha256: fromBase64(info.chunkHashListSha256),
      sink,
    });
    job.cancel = () => handle.cancel();
    try {
      await handle.result;
      if (writer) {
        try {
          await verifyStream(
            this.#o.provider,
            attachmentDecryptInput(info),
            cache.read(info.attachmentId),
          );
        } catch {
          await cache.delete([info.attachmentId]);
          await this.#fail(entry.attachmentId, 'invalid', 0);
          return;
        }
        await writer.complete();
      }
    } catch (error) {
      await writer?.flush().catch(() => undefined);
      await segments?.release().catch(() => undefined);
      if (error instanceof TransferError && error.code === 'cancelled' && job.stop) return;
      const held = await this.#held(entry).catch(() => 0);
      await this.#fail(
        entry.attachmentId,
        directFailureOf(error instanceof TransferError ? error : undefined),
        held,
      );
      return;
    }
    this.#live.delete(entry.attachmentId);
    await this.#setEntry(entry.attachmentId, { state: 'done', held: info.ciphertextSize });
    this.#settle(entry.attachmentId);
  }

  // Sending side

  #offerStore(): OfferStore {
    return {
      get: (attachmentId) => this.offers.get(attachmentId),
      source: async (offer) => {
        const stored = await this.offers.get(offer.attachmentId);
        const hashes = stored ? await this.offers.hashes(stored.attachmentId) : undefined;
        if (!stored || !hashes) throw new TransferError('refused', 'not_found');
        if (stored.source === 'cache') {
          const cache = this.#o.cache();
          if (!(await cache.isComplete(stored.attachmentId))) {
            throw new TransferError('refused', 'file_changed');
          }
          return ciphertextSource({
            ciphertextSize: ciphertextSizeFor(stored.plaintextSize),
            chunkHashes: hashes,
            read: (offset, length) => cache.readRange(stored.attachmentId, offset, offset + length),
          });
        }
        const file = await this.#original(stored);
        const info = infoIn(await this.#o.engine.getMessage(stored.messageId), stored.attachmentId);
        if (!info || file.size !== stored.plaintextSize) {
          throw new TransferError('refused', 'file_changed');
        }
        return plaintextSource(this.#o.provider, {
          key: fromBase64(info.key),
          noncePrefix: fromBase64(info.noncePrefix),
          plaintextSize: stored.plaintextSize,
          chunkHashes: hashes,
          read: async (offset, length) => {
            try {
              return new Uint8Array(await file.slice(offset, offset + length).arrayBuffer());
            } catch {
              // NotReadableError: the file changed on disk since it was picked.
              throw new TransferError('refused', 'file_changed');
            }
          },
        });
      },
      markDone: async (attachmentId, deviceId) => {
        await this.offers.markDone(attachmentId, deviceId);
        this.#offerList = await this.offers.all();
        this.#announce(true);
      },
    };
  }

  /** The big file's original: the tab's `File`, else the stored handle if access is allowed. */
  async #original(offer: WebOffer): Promise<File> {
    const held = this.#files.get(offer.attachmentId);
    if (held) return held;
    const handle = offer.hasHandle ? await fileHandles.get(offer.attachmentId) : undefined;
    if (!handle) throw new TransferError('refused', 'file_changed');
    if ((await readPermission(handle).catch(() => 'denied' as const)) !== 'granted') {
      if (!this.#needsAccess.has(offer.attachmentId)) {
        this.#needsAccess.add(offer.attachmentId);
        this.#announce(true);
      }
      const wait = new TransferError('refused', 'busy');
      wait.retryAfterMs = ACCESS_RETRY_MS;
      throw wait;
    }
    try {
      const file = await handle.getFile();
      this.#files.set(offer.attachmentId, file);
      this.#needsAccess.delete(offer.attachmentId);
      return file;
    } catch {
      throw new TransferError('refused', 'file_changed');
    }
  }

  /** Starts serving a file this tab just sent. */
  async share(input: ShareInput): Promise<void> {
    await this.start();
    const now = this.#now();
    const original = input.file !== undefined;
    if (input.file) this.#files.set(input.info.attachmentId, input.file);
    if (input.handle) {
      await fileHandles.put(input.info.attachmentId, input.handle).catch(() => undefined);
    }
    await this.offers.insert(
      {
        attachmentId: input.info.attachmentId,
        messageId: input.message.messageId,
        conversationId: input.message.conversationId,
        plaintextSize: input.info.plaintextSize,
        source: original ? 'file' : 'cache',
        allowed: input.allowed,
        doneDeviceIds: [],
        expiresAt: Math.min(now + DIRECT_OFFER_TTL_MS, input.message.expiresAt ?? Infinity),
        stopped: false,
        role: input.role,
        fileName: input.info.fileName ?? null,
        hasHandle: original && input.handle !== undefined,
        createdAt: now,
      },
      input.chunkHashes,
    );
    this.#offerList = await this.offers.all();
    this.#announce(true);
  }

  /** Stop sharing: later pulls are refused, running ones end, the original is let go. */
  async stopSharing(attachmentId: string): Promise<void> {
    await this.start();
    await this.offers.stop(attachmentId);
    this.#release(attachmentId);
    this.#offerList = await this.offers.all();
    this.#announce(true);
  }

  /** The user allowed access to the original again (in any tab): serve it. */
  allowAccess(attachmentId: string): void {
    this.#needsAccess.delete(attachmentId);
    this.#announce(true);
  }

  #release(attachmentId: string): void {
    this.transfers.stopServing(attachmentId);
    this.#files.delete(attachmentId);
    this.#needsAccess.delete(attachmentId);
    void fileHandles.delete([attachmentId]).catch(() => undefined);
  }

  /**
   * Offers of deleted messages go; an original is let go once its offer no longer serves;
   * downloads of deleted messages go with their copies.
   */
  async collect(): Promise<void> {
    const now = this.#now();
    const gone: string[] = [];
    for (const offer of await this.offers.all()) {
      const message = await this.#o.engine.getMessage(offer.messageId);
      if (!infoIn(message, offer.attachmentId)) gone.push(offer.attachmentId);
      else if (!offerLive(offer, now)) this.#release(offer.attachmentId);
    }
    for (const id of gone) this.#release(id);
    await this.offers.delete(gone);
    this.#offerList = await this.offers.all();

    const orphans: DownEntry[] = [];
    for (const entry of this.#entries) {
      if (this.#running.has(entry.attachmentId)) continue;
      const message = await this.#o.engine.getMessage(entry.messageId);
      if (!infoIn(message, entry.attachmentId)) orphans.push(entry);
    }
    for (const entry of orphans) await this.#dropCopy(entry).catch(() => undefined);
    if (orphans.length > 0) {
      const drop = new Set(orphans.map((e) => e.attachmentId));
      this.#entries = this.#entries.filter((e) => !drop.has(e.attachmentId));
      await this.#persist();
    }
    // OPFS files no download knows (a cancelled pull whose tab closed).
    if (this.#o.big.supported()) {
      const known = new Set(this.#entries.map((e) => e.attachmentId));
      for (const id of await this.#o.big.list().catch(() => [])) {
        if (!known.has(id)) await this.#o.big.delete(id).catch(() => undefined);
      }
    }
  }
}

/** The chunk hashes of an encrypted file as one buffer (32 bytes each). */
export function joinHashes(encrypted: Pick<EncryptedAttachment, 'chunkHashes'>): Uint8Array {
  const out = new Uint8Array(encrypted.chunkHashes.length * 32);
  encrypted.chunkHashes.forEach((hash, i) => out.set(hash, i * 32));
  return out;
}
