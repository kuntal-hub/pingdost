/**
 * File sources for the sender (ADR 0056 §5):
 * - `ciphertextSource`: the STREAM ciphertext copy in the app's vault (files under 100 MB);
 * - `plaintextSource`: the original file, encrypted chunk by chunk on demand with the
 *   manifest's key (no copy). Each chunk is checked against the committed hash before it may
 *   leave, so a file edited since it was sent stops as `file_changed` and no nonce ever covers
 *   two different plaintexts on the wire.
 */
import {
  CHUNK_SIZE,
  CIPHERTEXT_CHUNK_SIZE,
  ciphertextSizeFor,
  chunkCountFor,
} from '@pingdost/attachments';
import type { CryptoProvider } from '@pingdost/crypto';

import { bytesEqual } from './bytes';
import { TransferError, type FileSource } from './types';

/** Reads `length` bytes at `offset` (fewer only at the end of the file). */
export type ReadAt = (offset: number, length: number) => Promise<Uint8Array>;

export function ciphertextSource(input: {
  ciphertextSize: number;
  chunkHashes: Uint8Array;
  read: ReadAt;
}): FileSource {
  const chunkCount = input.chunkHashes.length / 32;
  return {
    chunkCount,
    ciphertextSize: input.ciphertextSize,
    chunkHashes: () => Promise.resolve(input.chunkHashes),
    async readChunk(index) {
      const offset = index * CIPHERTEXT_CHUNK_SIZE;
      const length = Math.min(CIPHERTEXT_CHUNK_SIZE, input.ciphertextSize - offset);
      const data = await input.read(offset, length);
      if (data.length !== length) throw new TransferError('refused', 'file_changed');
      return data;
    },
  };
}

export function plaintextSource(
  crypto: Pick<CryptoProvider, 'encryptAttachmentChunk'>,
  input: {
    key: Uint8Array;
    noncePrefix: Uint8Array;
    plaintextSize: number;
    chunkHashes: Uint8Array;
    read: ReadAt;
  },
): FileSource {
  const chunkCount = chunkCountFor(input.plaintextSize);
  if (input.chunkHashes.length !== chunkCount * 32) {
    throw new TransferError('invalid', undefined, 'the hash list does not match the file size');
  }
  return {
    chunkCount,
    ciphertextSize: ciphertextSizeFor(input.plaintextSize),
    chunkHashes: () => Promise.resolve(input.chunkHashes),
    async readChunk(index) {
      const offset = index * CHUNK_SIZE;
      const length = Math.min(CHUNK_SIZE, input.plaintextSize - offset);
      const plain = await input.read(offset, length);
      if (plain.length !== length) throw new TransferError('refused', 'file_changed');
      const last = index === chunkCount - 1;
      let chunk: { ciphertext: Uint8Array; sha256: Uint8Array };
      try {
        chunk = crypto.encryptAttachmentChunk(input.key, input.noncePrefix, index, last, plain);
      } catch {
        throw new TransferError('refused', 'file_changed');
      }
      if (!bytesEqual(chunk.sha256, input.chunkHashes.subarray(index * 32, index * 32 + 32))) {
        throw new TransferError('refused', 'file_changed');
      }
      return chunk.ciphertext;
    },
  };
}
