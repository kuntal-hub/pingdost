// The files this phone serves to other devices (ADR 0056), in migration 012's `direct_offers`.
// Writes go through the engine store's queue (`exclusive`), so they never land in an open batch.
import type { SqlDatabase } from '@/engine/sqlite-store';
import type { Offer } from '@pingdost/file-transfer';

export type OfferSource =
  /** The STREAM ciphertext copy in the vault (files under 100 MB). */
  | 'vault'
  /** The picked original, encrypted again chunk by chunk when pulled (100 MB and up). */
  | 'original';

export interface Recipient {
  userId: string;
  deviceId: string;
}

export interface StoredOffer extends Offer {
  source: OfferSource;
  /** The original's URI (`content://` or `file://`) when `source` is `original`. */
  sourceUri: string | null;
  chunkHashes: Uint8Array;
  /** Who may pull it, with their users (the bubble counts people, not devices). */
  allowed: Recipient[];
  createdAt: number;
  /** Shared over Wi-Fi Direct: a phone in range that asks again gets a new offer. */
  nearby: boolean;
}

interface Row {
  attachment_id: string;
  message_id: string;
  conversation_id: string;
  plaintext_size: number;
  source: string;
  source_uri: string | null;
  chunk_hashes: Uint8Array;
  allowed_devices: string;
  done_devices: string;
  expires_at: number;
  stopped: number;
  created_at: number;
  nearby: number;
}

const fromRow = (r: Row): StoredOffer => {
  const allowed = JSON.parse(r.allowed_devices) as Recipient[];
  return {
    attachmentId: r.attachment_id,
    messageId: r.message_id,
    conversationId: r.conversation_id,
    plaintextSize: r.plaintext_size,
    source: r.source === 'original' ? 'original' : 'vault',
    sourceUri: r.source_uri,
    // node:sqlite hands BLOBs back as Uint8Array; expo-sqlite too.
    chunkHashes: new Uint8Array(r.chunk_hashes),
    allowed,
    allowedDeviceIds: allowed.map((a) => a.deviceId),
    doneDeviceIds: JSON.parse(r.done_devices) as string[],
    expiresAt: r.expires_at,
    stopped: r.stopped !== 0,
    createdAt: r.created_at,
    nearby: r.nearby !== 0,
  };
};

export class OfferRepo {
  constructor(
    private readonly db: SqlDatabase,
    private readonly serialize: <T>(work: () => Promise<T>) => Promise<T> = (work) => work(),
  ) {}

  insert(offer: Omit<StoredOffer, 'allowedDeviceIds'>): Promise<void> {
    return this.serialize(async () => {
      await this.db.runAsync(
        `INSERT INTO direct_offers (attachment_id, message_id, conversation_id, plaintext_size,
           source, source_uri, chunk_hashes, allowed_devices, done_devices, expires_at, stopped,
           created_at, nearby)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?) ON CONFLICT (attachment_id) DO NOTHING`,
        [
          offer.attachmentId,
          offer.messageId,
          offer.conversationId,
          offer.plaintextSize,
          offer.source,
          offer.sourceUri,
          offer.chunkHashes,
          JSON.stringify(offer.allowed),
          JSON.stringify(offer.doneDeviceIds),
          offer.expiresAt,
          offer.stopped ? 1 : 0,
          offer.createdAt,
          offer.nearby ? 1 : 0,
        ],
      );
    });
  }

  async get(attachmentId: string): Promise<StoredOffer | undefined> {
    const row = await this.db.getFirstAsync<Row>(
      'SELECT * FROM direct_offers WHERE attachment_id = ?',
      [attachmentId],
    );
    return row ? fromRow(row) : undefined;
  }

  async forMessage(messageId: string): Promise<StoredOffer[]> {
    const rows = await this.db.getAllAsync<Row>(
      'SELECT * FROM direct_offers WHERE message_id = ? ORDER BY attachment_id',
      [messageId],
    );
    return rows.map(fromRow);
  }

  /** Every offer, newest first (the Transfers screen). */
  async all(): Promise<StoredOffer[]> {
    const rows = await this.db.getAllAsync<Row>(
      'SELECT * FROM direct_offers ORDER BY created_at DESC',
      [],
    );
    return rows.map(fromRow);
  }

  /** Records that `deviceId` has the whole file; returns the offer as it is now. */
  markDone(attachmentId: string, deviceId: string): Promise<StoredOffer | undefined> {
    return this.serialize(async () => {
      const offer = await this.get(attachmentId);
      if (!offer || offer.doneDeviceIds.includes(deviceId)) return offer;
      const done = [...offer.doneDeviceIds, deviceId];
      await this.db.runAsync('UPDATE direct_offers SET done_devices = ? WHERE attachment_id = ?', [
        JSON.stringify(done),
        attachmentId,
      ]);
      return { ...offer, doneDeviceIds: done };
    });
  }

  /** Stop sharing: later pulls are refused. */
  stop(attachmentId: string): Promise<void> {
    return this.serialize(async () => {
      await this.db.runAsync('UPDATE direct_offers SET stopped = 1 WHERE attachment_id = ?', [
        attachmentId,
      ]);
    });
  }

  /** Offers whose message was deleted (or deleted for everyone). */
  async orphans(): Promise<StoredOffer[]> {
    const rows = await this.db.getAllAsync<Row>(
      `SELECT o.* FROM direct_offers o LEFT JOIN messages m ON m.message_id = o.message_id
       WHERE m.message_id IS NULL OR m.attachment IS NULL`,
      [],
    );
    return rows.map(fromRow);
  }

  delete(attachmentIds: readonly string[]): Promise<void> {
    if (attachmentIds.length === 0) return Promise.resolve();
    return this.serialize(async () => {
      await this.db.runAsync(
        `DELETE FROM direct_offers WHERE attachment_id IN (${attachmentIds.map(() => '?').join(', ')})`,
        [...attachmentIds],
      );
    });
  }
}

/** Whether an offer still serves: not stopped, not expired, someone has yet to pull it. */
export function offerLive(offer: StoredOffer, now: number): boolean {
  return (
    !offer.stopped &&
    offer.expiresAt > now &&
    offer.allowedDeviceIds.some((id) => !offer.doneDeviceIds.includes(id))
  );
}
