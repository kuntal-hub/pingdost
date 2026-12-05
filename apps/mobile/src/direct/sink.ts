// Where a pulled direct file lands (ADR 0056): its STREAM ciphertext in the vault, chunk by
// chunk, exactly like a staged download's copy. A pull resumes after the whole chunks already
// there; a chunk cut short by a crash is written over (every chunk but the last is full size).
import { FileMode, type File } from 'expo-file-system';

import { CIPHERTEXT_CHUNK_SIZE } from '@pingdost/attachments';
import type { FileSink } from '@pingdost/file-transfer';

/** Whole chunks in a partial copy of `size` bytes (all of them once it is complete). */
export function chunksIn(size: number, ciphertextSize: number, chunkCount: number): number {
  if (size >= ciphertextSize) return chunkCount;
  return Math.min(chunkCount, Math.floor(size / CIPHERTEXT_CHUNK_SIZE));
}

export class VaultSink implements FileSink {
  #handle: ReturnType<File['open']> | undefined;

  constructor(
    readonly file: File,
    readonly ciphertextSize: number,
    readonly chunkCount: number,
  ) {}

  #open() {
    if (!this.#handle) {
      if (!this.file.exists) this.file.create({ intermediates: true });
      this.#handle = this.file.open(FileMode.ReadWrite);
    }
    return this.#handle;
  }

  have(): Promise<number> {
    const size = this.file.exists ? this.file.size : 0;
    return Promise.resolve(chunksIn(size, this.ciphertextSize, this.chunkCount));
  }

  async write(index: number, ciphertext: Uint8Array): Promise<void> {
    const handle = this.#open();
    handle.offset = index * CIPHERTEXT_CHUNK_SIZE;
    await handle.writeBytes(ciphertext);
  }

  finish(): Promise<void> {
    this.close();
    const size = this.file.exists ? this.file.size : 0;
    if (size !== this.ciphertextSize) {
      return Promise.reject(new Error('the copy is not the size the sender committed'));
    }
    return Promise.resolve();
  }

  close(): void {
    this.#handle?.close();
    this.#handle = undefined;
  }
}
