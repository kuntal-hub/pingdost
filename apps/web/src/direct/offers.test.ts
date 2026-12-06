/**
 * The offers this browser serves (Phase 51), sealed in IndexedDB (fake-indexeddb, real vault
 * key): stored with their chunk hashes, marked done per device, stopped, deleted.
 */
import { describe, expect, it } from 'vitest';

import { PingdostDb, SealedRecords, vaultKey } from '@pingdost/web-store';

import { offerLive, WebOfferRepo, type WebOffer } from './offers';

function offer(id: string, now: number): Omit<WebOffer, 'allowedDeviceIds'> {
  return {
    attachmentId: id,
    messageId: `m-${id}`,
    conversationId: 'c1',
    plaintextSize: 3_000_000_000,
    source: 'file',
    allowed: [
      { userId: 'bob', deviceId: 'bob-phone' },
      { userId: 'bob', deviceId: 'bob-web' },
    ],
    doneDeviceIds: [],
    expiresAt: now + 60_000,
    stopped: false,
    role: 'file',
    fileName: 'movie.mp4',
    hasHandle: true,
    createdAt: now,
  };
}

describe('WebOfferRepo', () => {
  it('keeps offers sealed with their chunk hashes', async () => {
    const db = new PingdostDb(`offers-${Date.now()}`);
    const key = await vaultKey(db);
    const repo = new WebOfferRepo(() => Promise.resolve(new SealedRecords(db, key)));
    const now = Date.now();
    const hashes = new Uint8Array(32 * 3).map((_, i) => i);
    await repo.insert(offer('a', now), hashes);
    await repo.insert(offer('b', now), new Uint8Array(32));

    const a = await repo.get('a');
    expect(a).toMatchObject({ allowedDeviceIds: ['bob-phone', 'bob-web'], hasHandle: true });
    expect(await repo.hashes('a')).toEqual(hashes);
    expect(offerLive(a!, now)).toBe(true);
    // Nothing readable at rest: the list is sealed.
    const raw = JSON.stringify(await db.records.toArray());
    expect(raw).not.toContain('movie.mp4');

    // Done devices are counted once; everyone done ends the offer.
    await Promise.all([repo.markDone('a', 'bob-web'), repo.markDone('a', 'bob-web')]);
    expect((await repo.get('a'))?.doneDeviceIds).toEqual(['bob-web']);
    await repo.markDone('a', 'bob-phone');
    expect(offerLive((await repo.get('a'))!, now)).toBe(false);

    await repo.stop('b');
    expect((await repo.get('b'))?.stopped).toBe(true);
    await repo.delete(['a']);
    expect((await repo.all()).map((o) => o.attachmentId)).toEqual(['b']);
    expect(await repo.hashes('a')).toBeUndefined();
  });
});
