// Where a pulled direct file lands in this browser (ADR 0056 §6, Phase 51):
// - under 100 MB, the attachment cache (IndexedDB), like a staged download;
// - 100 MB and up, OPFS segments (`big-store.ts`).
// Either holds the same STREAM ciphertext as any attachment. A pull resumes after the whole
// chunks already stored.
import { CIPHERTEXT_CHUNK_SIZE } from '@pingdost/attachments';
import type { FileSink } from '@pingdost/file-transfer';
import type { FileWriter } from '@pingdost/web-store';

import { SEGMENT_BYTES, SEGMENT_CHUNKS, type BigFileStore, type SegmentWriter } from './big-store';

/** Whole chunks in a partial copy of `size` bytes (all of them once it is complete). */
export function chunksIn(size: number, ciphertextSize: number, chunkCount: number): number {
  if (size >= ciphertextSize) return chunkCount;
  return Math.min(chunkCount, Math.floor(size / CIPHERTEXT_CHUNK_SIZE));
}

/**
 * Into the attachment cache. The cache stores bytes in 1 MiB pieces that don't line up with
 * chunks, so a resumed pull may resend a chunk whose start is stored already: only its new tail
 * is appended (the chunk was checked against its hash, so the stored start is the same bytes).
 */
export class CacheSink implements FileSink {
  constructor(
    private readonly writer: FileWriter,
    private readonly ciphertextSize: number,
    private readonly chunkCount: number,
  ) {}

  have(): Promise<number> {
    return Promise.resolve(chunksIn(this.writer.stored, this.ciphertextSize, this.chunkCount));
  }

  async write(index: number, ciphertext: Uint8Array): Promise<void> {
    const skip = this.writer.stored - index * CIPHERTEXT_CHUNK_SIZE;
    if (skip < 0) throw new Error('chunks must arrive in order');
    if (skip >= ciphertext.length) return;
    await this.writer.append(skip > 0 ? ciphertext.subarray(skip) : ciphertext);
  }

  async finish(): Promise<void> {
    await this.writer.flush();
    if (this.writer.stored !== this.ciphertextSize) {
      throw new Error('the copy is not the size the sender committed');
    }
  }
}

/**
 * Into OPFS segments. A segment is committed when it fills, when the pull stops (`release`)
 * and at the end, so a pause keeps every chunk received; a crash loses at most the open segment.
 */
export class SegmentSink implements FileSink {
  #writer: SegmentWriter | undefined;
  #segment = -1;

  constructor(
    private readonly store: BigFileStore,
    private readonly id: string,
    private readonly ciphertextSize: number,
    private readonly chunkCount: number,
  ) {}

  /** Commits the open segment (before a resume reads what is stored, and on pause/cancel). */
  async release(): Promise<void> {
    const writer = this.#writer;
    this.#writer = undefined;
    this.#segment = -1;
    await writer?.close();
  }

  async have(): Promise<number> {
    await this.release();
    let bytes = 0;
    for (const size of await this.store.segments(this.id)) {
      bytes += size;
      if (size !== SEGMENT_BYTES) break;
    }
    return chunksIn(bytes, this.ciphertextSize, this.chunkCount);
  }

  async write(index: number, ciphertext: Uint8Array): Promise<void> {
    const segment = Math.floor(index / SEGMENT_CHUNKS);
    if (!this.#writer || this.#segment !== segment) {
      await this.release();
      // The first chunk of a segment, or the first one of this pull: the segment keeps exactly
      // the chunks before `index`, and nothing after it survives.
      const keep = (index - segment * SEGMENT_CHUNKS) * CIPHERTEXT_CHUNK_SIZE;
      await this.store.dropFrom(this.id, segment + 1);
      this.#writer = await this.store.open(this.id, segment, keep);
      this.#segment = segment;
    }
    await this.#writer.write(ciphertext);
    if ((index + 1) % SEGMENT_CHUNKS === 0) await this.release();
  }

  async finish(): Promise<void> {
    await this.release();
    const size = (await this.store.segments(this.id)).reduce((sum, s) => sum + s, 0);
    if (size !== this.ciphertextSize) {
      throw new Error('the copy is not the size the sender committed');
    }
  }
}
