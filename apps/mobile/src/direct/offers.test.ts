import { describe, expect, it } from 'vitest';

import { migratedDatabase } from '@/db/testing';

import { offerLive, OfferRepo, type StoredOffer } from './offers';

const NOW = 1_800_000_000_000;

function offer(
  id: string,
  patch: Partial<StoredOffer> = {},
): Omit<StoredOffer, 'allowedDeviceIds'> {
  return {
    attachmentId: id,
    messageId: `m-${id}`,
    conversationId: 'c-1',
    plaintextSize: 150_000_000,
    source: 'original',
    sourceUri: 'content://docs/video.mp4',
    chunkHashes: new Uint8Array(64).fill(7),
    allowed: [
      { userId: 'bob', deviceId: 'bob-phone' },
      { userId: 'bob', deviceId: 'bob-web' },
    ],
    doneDeviceIds: [],
    expiresAt: NOW + 86_400_000,
    stopped: false,
    createdAt: NOW,
    nearby: false,
    ...patch,
  };
}

describe('OfferRepo (migration 012)', () => {
  it('stores an offer and reads it back with its device list and hashes', async () => {
    const repo = new OfferRepo(await migratedDatabase());
    await repo.insert(offer('a'));
    const stored = await repo.get('a');
    expect(stored).toMatchObject({
      attachmentId: 'a',
      source: 'original',
      sourceUri: 'content://docs/video.mp4',
      allowedDeviceIds: ['bob-phone', 'bob-web'],
      doneDeviceIds: [],
      stopped: false,
    });
    expect(Buffer.from(stored!.chunkHashes).equals(Buffer.alloc(64, 7))).toBe(true);
    expect(await repo.forMessage('m-a')).toHaveLength(1);
    // A second insert of the same file changes nothing.
    await repo.insert(offer('a', { plaintextSize: 1 }));
    expect((await repo.get('a'))?.plaintextSize).toBe(150_000_000);
  });

  it('keeps whether the file was shared nearby (migration 013)', async () => {
    const repo = new OfferRepo(await migratedDatabase());
    await repo.insert(offer('far'));
    await repo.insert(offer('near', { nearby: true }));
    expect((await repo.get('far'))?.nearby).toBe(false);
    expect((await repo.get('near'))?.nearby).toBe(true);
  });

  it('records each device once, and stops', async () => {
    const repo = new OfferRepo(await migratedDatabase());
    await repo.insert(offer('a'));
    await repo.markDone('a', 'bob-phone');
    const again = await repo.markDone('a', 'bob-phone');
    expect(again?.doneDeviceIds).toEqual(['bob-phone']);
    await repo.stop('a');
    expect((await repo.get('a'))?.stopped).toBe(true);
    expect(await repo.markDone('missing', 'bob-phone')).toBeUndefined();
  });

  it('lists newest first, finds offers whose message is gone, and deletes', async () => {
    const repo = new OfferRepo(await migratedDatabase());
    await repo.insert(offer('old', { createdAt: NOW - 10 }));
    await repo.insert(offer('new', { createdAt: NOW }));
    expect((await repo.all()).map((o) => o.attachmentId)).toEqual(['new', 'old']);
    // No message rows exist here: both are orphans.
    expect((await repo.orphans()).map((o) => o.attachmentId).sort()).toEqual(['new', 'old']);
    await repo.delete(['old']);
    expect((await repo.all()).map((o) => o.attachmentId)).toEqual(['new']);
  });
});

describe('offerLive', () => {
  const base = { ...offer('a'), allowedDeviceIds: ['bob-phone', 'bob-web'] };
  it('serves until stopped, expired or everyone has it', () => {
    expect(offerLive(base, NOW)).toBe(true);
    expect(offerLive({ ...base, stopped: true }, NOW)).toBe(false);
    expect(offerLive(base, base.expiresAt)).toBe(false);
    expect(offerLive({ ...base, doneDeviceIds: ['bob-phone'] }, NOW)).toBe(true);
    expect(offerLive({ ...base, doneDeviceIds: ['bob-phone', 'bob-web'] }, NOW)).toBe(false);
  });
});
