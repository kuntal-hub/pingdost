// The files this browser serves to other devices (ADR 0056 §5, Phase 51), sealed in IndexedDB
// like the pending uploads: one list of offers, and each offer's chunk hashes in a record of
// their own (32 bytes per 64 KiB chunk: 1.5 MB for a 3 GB file). Writes run one at a time.
import type { Offer, Recipient } from '@pingdost/file-transfer';
import { fromBase64, toBase64 } from '@pingdost/protocol';
import type { SealedRecords } from '@pingdost/web-store';

export type WebOfferSource =
  /** The STREAM ciphertext in the attachment cache (files under 100 MB). */
  | 'cache'
  /** The picked original, encrypted again chunk by chunk when pulled (100 MB and up). */
  | 'file';

export interface WebOffer extends Offer {
  source: WebOfferSource;
  /** Who may pull it, with their users (the bubble counts devices). */
  allowed: Recipient[];
  role: 'file' | 'thumbnail';
  fileName: string | null;
  /** A file handle was stored (Chrome/Edge): readable after a reload, with permission. */
  hasHandle: boolean;
  createdAt: number;
}

const LIST = 'direct-offers';
const hashesKey = (attachmentId: string) => `direct-offer-hashes:${attachmentId}`;

export class WebOfferRepo {
  #queue: Promise<unknown> = Promise.resolve();

  constructor(private readonly records: () => Promise<SealedRecords>) {}

  #serial<T>(work: () => Promise<T>): Promise<T> {
    const next = this.#queue.then(work);
    this.#queue = next.catch(() => undefined);
    return next;
  }

  async all(): Promise<WebOffer[]> {
    return (await (await this.records()).get<WebOffer[]>(LIST)) ?? [];
  }

  async get(attachmentId: string): Promise<WebOffer | undefined> {
    return (await this.all()).find((o) => o.attachmentId === attachmentId);
  }

  async hashes(attachmentId: string): Promise<Uint8Array | undefined> {
    const stored = await (await this.records()).get<string>(hashesKey(attachmentId));
    return stored === undefined ? undefined : fromBase64(stored);
  }

  insert(offer: Omit<WebOffer, 'allowedDeviceIds'>, chunkHashes: Uint8Array): Promise<void> {
    return this.#serial(async () => {
      const records = await this.records();
      await records.put(hashesKey(offer.attachmentId), toBase64(chunkHashes));
      const list = (await this.all()).filter((o) => o.attachmentId !== offer.attachmentId);
      const full: WebOffer = { ...offer, allowedDeviceIds: offer.allowed.map((a) => a.deviceId) };
      await records.put(LIST, [full, ...list]);
    });
  }

  #update(
    attachmentId: string,
    change: (offer: WebOffer) => WebOffer,
  ): Promise<WebOffer | undefined> {
    return this.#serial(async () => {
      const list = await this.all();
      let updated: WebOffer | undefined;
      const next = list.map((o) => (o.attachmentId === attachmentId ? (updated = change(o)) : o));
      if (updated) await (await this.records()).put(LIST, next);
      return updated;
    });
  }

  /** Records that `deviceId` has the whole file; returns the offer as it is now. */
  markDone(attachmentId: string, deviceId: string): Promise<WebOffer | undefined> {
    return this.#update(attachmentId, (o) =>
      o.doneDeviceIds.includes(deviceId)
        ? o
        : { ...o, doneDeviceIds: [...o.doneDeviceIds, deviceId] },
    );
  }

  /** Stop sharing: later pulls are refused. */
  stop(attachmentId: string): Promise<WebOffer | undefined> {
    return this.#update(attachmentId, (o) => ({ ...o, stopped: true }));
  }

  delete(attachmentIds: readonly string[]): Promise<void> {
    if (attachmentIds.length === 0) return Promise.resolve();
    return this.#serial(async () => {
      const records = await this.records();
      const list = await this.all();
      await records.put(
        LIST,
        list.filter((o) => !attachmentIds.includes(o.attachmentId)),
      );
      for (const id of attachmentIds) await records.delete(hashesKey(id));
    });
  }
}

/** Whether an offer still serves: not stopped, not expired, someone has yet to pull it. */
export function offerLive(offer: Offer, now: number): boolean {
  return (
    !offer.stopped &&
    offer.expiresAt > now &&
    offer.allowedDeviceIds.some((id) => !offer.doneDeviceIds.includes(id))
  );
}
