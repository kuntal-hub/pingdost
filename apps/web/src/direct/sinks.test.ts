/**
 * Where pulled direct files land (Phase 51): OPFS segments (a fake store in Node) and the
 * attachment cache (fake-indexeddb). Both resume after the whole chunks they hold: a paused
 * pull keeps everything, a crash loses at most the open segment, and the cache's pieces (which
 * don't line up with chunks) get only the new tail of a chunk sent again.
 */
import { describe, expect, it } from 'vitest';

import { CIPHERTEXT_CHUNK_SIZE } from '@pingdost/attachments';
import { FileCache, PingdostDb } from '@pingdost/web-store';

import { MemoryBigStore, SEGMENT_BYTES, SEGMENT_CHUNKS } from './big-store';
import { CacheSink, SegmentSink } from './sinks';

/** A ciphertext of `chunks` full chunks plus a short last one; chunk i is filled with i. */
function cipher(chunks: number, tail = 1_000) {
  const size = chunks * CIPHERTEXT_CHUNK_SIZE + tail;
  const parts = Array.from({ length: chunks + 1 }, (_, i) =>
    new Uint8Array(i < chunks ? CIPHERTEXT_CHUNK_SIZE : tail).fill(i % 251),
  );
  const whole = Buffer.concat(parts);
  return { size, parts, whole, count: parts.length };
}

async function bytesOf(blob: Blob): Promise<Buffer> {
  return Buffer.from(await blob.arrayBuffer());
}

describe('SegmentSink (OPFS)', () => {
  const file = cipher(SEGMENT_CHUNKS + 20);

  it('writes segments of 256 chunks and checks the size at the end', async () => {
    const store = new MemoryBigStore();
    const sink = new SegmentSink(store, 'a', file.size, file.count);
    expect(await sink.have()).toBe(0);
    for (const [i, part] of file.parts.entries()) await sink.write(i, part);
    await sink.finish();
    expect(await store.segments('a')).toEqual([SEGMENT_BYTES, file.size - SEGMENT_BYTES]);
    expect((await bytesOf(await store.blob('a'))).equals(file.whole)).toBe(true);
    expect(await sink.have()).toBe(file.count);
  });

  it('keeps every chunk of a paused pull and resumes after them', async () => {
    const store = new MemoryBigStore();
    const first = new SegmentSink(store, 'b', file.size, file.count);
    for (let i = 0; i < SEGMENT_CHUNKS + 7; i++) await first.write(i, file.parts[i]!);
    await first.release(); // pause
    const again = new SegmentSink(store, 'b', file.size, file.count);
    const from = await again.have();
    expect(from).toBe(SEGMENT_CHUNKS + 7);
    for (let i = from; i < file.count; i++) await again.write(i, file.parts[i]!);
    await again.finish();
    expect((await bytesOf(await store.blob('b'))).equals(file.whole)).toBe(true);
  });

  it('loses only the open segment in a crash, and rewrites from there', async () => {
    const store = new MemoryBigStore();
    const crashed = new SegmentSink(store, 'c', file.size, file.count);
    for (let i = 0; i < SEGMENT_CHUNKS + 7; i++) await crashed.write(i, file.parts[i]!);
    // The tab closed: the second segment was never committed.
    const again = new SegmentSink(store, 'c', file.size, file.count);
    expect(await again.have()).toBe(SEGMENT_CHUNKS);
    for (let i = SEGMENT_CHUNKS; i < file.count; i++) await again.write(i, file.parts[i]!);
    await again.finish();
    expect((await bytesOf(await store.blob('c'))).equals(file.whole)).toBe(true);
  });

  it('refuses a copy of the wrong size', async () => {
    const store = new MemoryBigStore();
    const sink = new SegmentSink(store, 'd', file.size + 1, file.count);
    for (const [i, part] of file.parts.entries()) await sink.write(i, part);
    await expect(sink.finish()).rejects.toThrow(/size/);
  });
});

describe('CacheSink (IndexedDB)', () => {
  const file = cipher(12, 5_000);

  async function readAll(cache: FileCache, id: string): Promise<Buffer> {
    const parts: Uint8Array[] = [];
    for await (const piece of cache.read(id)) parts.push(piece);
    return Buffer.concat(parts);
  }

  it('appends only the new tail of a chunk sent again after a crash', async () => {
    // 100,000-byte pieces: never on a chunk boundary.
    const cache = new FileCache(new PingdostDb(`sink-${Date.now()}`), Date.now, 100_000);
    const first = new CacheSink(await cache.writer('f', file.size), file.size, file.count);
    for (let i = 0; i < 5; i++) await first.write(i, file.parts[i]!);
    // 5 chunks = 327,760 bytes: 3 pieces stored, the rest only buffered when the tab closed.
    const writer = await cache.writer('f', file.size);
    expect(writer.stored).toBe(300_000);
    const again = new CacheSink(writer, file.size, file.count);
    const from = await again.have();
    expect(from).toBe(4);
    for (let i = from; i < file.count; i++) await again.write(i, file.parts[i]!);
    await again.finish();
    await writer.complete();
    expect((await readAll(cache, 'f')).equals(file.whole)).toBe(true);
  });
});
