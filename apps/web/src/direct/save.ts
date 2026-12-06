// Saving a big received direct file (ADR 0056 §6, Phase 51): its OPFS ciphertext is decrypted
// 1 MiB at a time, every chunk authenticated and the whole-file hash checked at the end.
// - Chrome/Edge: straight into the file picked in the save dialog (a failed check aborts the
//   write, so no broken file is left).
// - Other browsers: into an OPFS scratch file that the browser then downloads; the scratch copy
//   is deleted a minute later.
// The plaintext never goes into IndexedDB or memory as a whole.
import { decryptStream, type DecryptInput } from '@pingdost/attachments';
import type { CryptoProvider } from '@pingdost/crypto/core';

import type { BigFileStore, SegmentWriter } from './big-store';
import { saveFilePicker } from './fs-access';

const READ_BYTES = 1_048_576;
const SCRATCH_KEEP_MS = 60_000;

export async function* blobChunks(blob: Blob): AsyncGenerator<Uint8Array> {
  for (let offset = 0; offset < blob.size; offset += READ_BYTES) {
    yield new Uint8Array(await blob.slice(offset, offset + READ_BYTES).arrayBuffer());
  }
}

/** Decrypts `cipher` into `out`; on any failure `out` is aborted and the error rethrown. */
export async function decryptInto(
  provider: CryptoProvider,
  input: DecryptInput,
  cipher: AsyncIterable<Uint8Array>,
  out: SegmentWriter,
  onProgress?: (plaintextBytes: number) => void,
): Promise<void> {
  let done = 0;
  try {
    for await (const plain of decryptStream(provider, input, cipher)) {
      await out.write(plain);
      done += plain.length;
      onProgress?.(done);
    }
  } catch (error) {
    await out.abort().catch(() => undefined);
    throw error;
  }
  await out.close();
}

export interface SaveDeps {
  provider: CryptoProvider;
  store: BigFileStore;
  /** Starts the browser's download of a finished scratch file. */
  download?: (file: File, name: string) => void;
  /** False: skip the save dialog even where there is one (the dev check). */
  dialog?: boolean;
  onProgress?: (plaintextBytes: number) => void;
}

/** Where the plaintext went: the user's file, or a browser download. Undefined: closed dialog. */
export type SaveResult = 'saved' | 'downloaded' | undefined;

/** Saves the stored ciphertext of `attachmentId` as `name`. Call it from a click. */
export async function saveBigFile(
  attachmentId: string,
  input: DecryptInput,
  name: string,
  deps: SaveDeps,
): Promise<SaveResult> {
  // The dialog first, while the click still counts as a user gesture.
  const picker = deps.dialog === false ? undefined : saveFilePicker();
  if (picker) {
    let handle: FileSystemFileHandle;
    try {
      handle = await picker({ suggestedName: name });
    } catch (error) {
      if (error instanceof DOMException && error.name === 'AbortError') return undefined;
      throw error;
    }
    const stream = await handle.createWritable();
    const out: SegmentWriter = {
      write: (data) => stream.write(data as Uint8Array<ArrayBuffer>),
      close: () => stream.close(),
      abort: () => stream.abort(),
    };
    const blob = await deps.store.blob(attachmentId);
    await decryptInto(deps.provider, input, blobChunks(blob), out, deps.onProgress);
    return 'saved';
  }
  const scratch = await deps.store.scratch(`${attachmentId}-${Date.now()}`);
  try {
    const blob = await deps.store.blob(attachmentId);
    await decryptInto(deps.provider, input, blobChunks(blob), scratch.writer, deps.onProgress);
    const file = await scratch.file();
    (deps.download ?? downloadFile)(file, name);
  } finally {
    setTimeout(() => void scratch.remove(), SCRATCH_KEEP_MS);
  }
  return 'downloaded';
}

function downloadFile(file: File, name: string): void {
  const url = URL.createObjectURL(file);
  try {
    const link = document.createElement('a');
    link.href = url;
    link.download = name;
    link.rel = 'noopener';
    document.body.append(link);
    link.click();
    link.remove();
  } finally {
    setTimeout(() => URL.revokeObjectURL(url), SCRATCH_KEEP_MS);
  }
}
