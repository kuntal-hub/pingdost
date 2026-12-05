// Reading a file to send where it is (ADR 0056): a `content://` document straight from its
// provider through the PingdostFiles module (random access, no copy), anything else through
// expo-file-system. Also the "Preparing…" pass of a big direct file: one read through the
// original to commit its chunk hashes, with the ciphertext thrown away (nothing is copied).
import { Directory, File, Paths } from 'expo-file-system';

import { readChunks, READ_BYTES, readRange } from '@/attachments/files';
import { encryptStream, type EncryptedAttachment } from '@pingdost/attachments';
import type { CryptoProvider } from '@pingdost/crypto/core';

import { PingdostFiles } from './native';

export const isContentUri = (uri: string) => uri.startsWith('content://');

/** The file's size in bytes (-1 when it cannot be read). */
export async function sourceSize(uri: string): Promise<number> {
  if (isContentUri(uri) && PingdostFiles) return PingdostFiles.sizeOf(uri);
  const file = new File(uri);
  return file.exists ? file.size : -1;
}

/** `length` bytes at `offset`. */
export function readSourceAt(uri: string, offset: number, length: number): Promise<Uint8Array> {
  if (isContentUri(uri) && PingdostFiles) return PingdostFiles.readAt(uri, offset, length);
  return readRange(new File(uri), offset, offset + length);
}

/** The file's bytes in order, about 1 MiB at a time. */
export async function* readSourceChunks(uri: string): AsyncGenerator<Uint8Array> {
  if (!(isContentUri(uri) && PingdostFiles)) {
    yield* readChunks(new File(uri));
    return;
  }
  const files = PingdostFiles;
  try {
    for (let offset = 0; ;) {
      const bytes = await files.readAt(uri, offset, READ_BYTES);
      if (bytes.length === 0) return;
      offset += bytes.length;
      yield bytes;
    }
  } finally {
    files.closeReader(uri);
  }
}

export class PrepareCancelled extends Error {
  constructor() {
    super('Cancelled.');
    this.name = 'PrepareCancelled';
  }
}

/**
 * Encrypts the original once to learn its chunk hashes and the manifest's commitments; the
 * ciphertext goes nowhere. The same key and nonce prefix later re-make each chunk on demand.
 */
export async function prepareDirect(
  provider: CryptoProvider,
  uri: string,
  size: number,
  onProgress: (fraction: number) => void,
  cancelled: () => boolean,
): Promise<EncryptedAttachment> {
  let read = 0;
  async function* counted(): AsyncGenerator<Uint8Array> {
    for await (const bytes of readSourceChunks(uri)) {
      if (cancelled()) throw new PrepareCancelled();
      read += bytes.length;
      onProgress(size > 0 ? Math.min(1, read / size) : 1);
      yield bytes;
    }
  }
  const stream = encryptStream(provider, counted());
  for (;;) {
    const next = await stream.next();
    if (next.done) {
      if (next.value.plaintextSize !== size) {
        throw new Error('The file changed while it was being prepared.');
      }
      return next.value;
    }
  }
}

/** One buffer from the per-chunk hashes (32 bytes each). */
export function joinHashes(hashes: Uint8Array[]): Uint8Array {
  const out = new Uint8Array(hashes.length * 32);
  hashes.forEach((hash, i) => out.set(hash, i * 32));
  return out;
}

/**
 * Where an app-made copy of a big file is kept while it is shared (a gallery pick or a
 * compressed video: the pickers hand back copies). Deleted when sharing ends.
 */
export function keptOriginalsDir(): Directory {
  const dir = new Directory(Paths.document, 'direct-originals');
  if (!dir.exists) dir.create({ intermediates: true, idempotent: true });
  return dir;
}
