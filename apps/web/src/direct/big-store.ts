// Where this browser keeps direct files of 100 MB and up (ADR 0056 §6, Phase 51): their STREAM
// ciphertext in the origin private file system (OPFS), outside IndexedDB, in segments of 256
// chunks (16 MiB). OPFS writes on the page's thread go through `createWritable`, which commits
// only on `close()`: one file per segment keeps a crash's loss to the open segment, and a resume
// copies at most that segment again (`keepExistingData`). Reading back is one `Blob` of the
// segments' `File`s, so nothing is copied to save a file.
import { CIPHERTEXT_CHUNK_SIZE } from '@pingdost/attachments';

/** Chunks per segment file. */
export const SEGMENT_CHUNKS = 256;
export const SEGMENT_BYTES = SEGMENT_CHUNKS * CIPHERTEXT_CHUNK_SIZE;

export interface SegmentWriter {
  write(data: Uint8Array): Promise<void>;
  /** Commits what was written. */
  close(): Promise<void>;
  /** Drops what was written since it opened. */
  abort(): Promise<void>;
}

export interface BigFileStore {
  /** OPFS with writable streams (Chrome, Edge, Firefox, Safari 26). */
  supported(): boolean;
  /** The committed sizes of a file's segments, in order, up to the first one missing. */
  segments(id: string): Promise<number[]>;
  /** Opens segment `index`, keeping its first `keepBytes` bytes, and writes after them. */
  open(id: string, index: number, keepBytes: number): Promise<SegmentWriter>;
  /** Deletes segments from `index` on. */
  dropFrom(id: string, index: number): Promise<void>;
  /** The whole file (its segments one after the other). */
  blob(id: string): Promise<Blob>;
  delete(id: string): Promise<void>;
  /** Every file kept (attachment IDs). */
  list(): Promise<string[]>;
  /** A scratch file (a plaintext copy for Save in browsers with no save dialog). */
  scratch(name: string): Promise<{
    writer: SegmentWriter;
    file(): Promise<File>;
    remove(): Promise<void>;
  }>;
}

const segmentName = (id: string, index: number) => `${id}.${index}`;
const DIR = 'direct';
const SCRATCH_DIR = 'direct-scratch';

type IterableDirectory = FileSystemDirectoryHandle & { keys(): AsyncIterable<string> };
type Writable = FileSystemWritableFileStream;

function isNotFound(error: unknown): boolean {
  return error instanceof DOMException && error.name === 'NotFoundError';
}

function writerOf(stream: Writable): SegmentWriter {
  return {
    write: (data) => stream.write(data as Uint8Array<ArrayBuffer>),
    close: () => stream.close(),
    abort: () => stream.abort(),
  };
}

export class OpfsBigStore implements BigFileStore {
  #dir: Promise<FileSystemDirectoryHandle> | undefined;

  supported(): boolean {
    return (
      typeof navigator !== 'undefined' &&
      typeof navigator.storage?.getDirectory === 'function' &&
      typeof FileSystemFileHandle !== 'undefined' &&
      'createWritable' in FileSystemFileHandle.prototype
    );
  }

  async #directory(name = DIR): Promise<FileSystemDirectoryHandle> {
    if (name !== DIR) {
      return (await navigator.storage.getDirectory()).getDirectoryHandle(name, { create: true });
    }
    this.#dir ??= navigator.storage
      .getDirectory()
      .then((root) => root.getDirectoryHandle(DIR, { create: true }));
    return this.#dir;
  }

  async #file(id: string, index: number): Promise<File | undefined> {
    const dir = await this.#directory();
    try {
      return await (await dir.getFileHandle(segmentName(id, index))).getFile();
    } catch (error) {
      if (isNotFound(error)) return undefined;
      throw error;
    }
  }

  async segments(id: string): Promise<number[]> {
    const sizes: number[] = [];
    for (let index = 0; ; index++) {
      const file = await this.#file(id, index);
      if (!file) return sizes;
      sizes.push(file.size);
    }
  }

  async open(id: string, index: number, keepBytes: number): Promise<SegmentWriter> {
    const dir = await this.#directory();
    const handle = await dir.getFileHandle(segmentName(id, index), { create: true });
    const stream = await handle.createWritable({ keepExistingData: keepBytes > 0 });
    if (keepBytes > 0) {
      await stream.truncate(keepBytes);
      await stream.seek(keepBytes);
    }
    return writerOf(stream);
  }

  async dropFrom(id: string, index: number): Promise<void> {
    const dir = await this.#directory();
    for (let i = index; ; i++) {
      try {
        await dir.removeEntry(segmentName(id, i));
      } catch (error) {
        if (isNotFound(error)) return;
        throw error;
      }
    }
  }

  async blob(id: string): Promise<Blob> {
    const parts: File[] = [];
    for (let index = 0; ; index++) {
      const file = await this.#file(id, index);
      if (!file) break;
      parts.push(file);
    }
    return new Blob(parts);
  }

  delete(id: string): Promise<void> {
    return this.dropFrom(id, 0);
  }

  async list(): Promise<string[]> {
    const dir = (await this.#directory()) as IterableDirectory;
    const ids = new Set<string>();
    for await (const name of dir.keys()) ids.add(name.replace(/\.\d+$/, ''));
    return [...ids];
  }

  async scratch(name: string) {
    const dir = await this.#directory(SCRATCH_DIR);
    const handle = await dir.getFileHandle(name, { create: true });
    const stream = await handle.createWritable({ keepExistingData: false });
    return {
      writer: writerOf(stream),
      file: () => handle.getFile(),
      remove: () => dir.removeEntry(name).catch(() => undefined),
    };
  }
}

/** Removes everything kept here (sign-out). */
export async function wipeBigStore(): Promise<void> {
  if (typeof navigator === 'undefined' || !navigator.storage?.getDirectory) return;
  const root = await navigator.storage.getDirectory();
  for (const name of [DIR, SCRATCH_DIR]) {
    await root.removeEntry(name, { recursive: true }).catch(() => undefined);
  }
}

/** The same in memory, for tests (Node has no OPFS). */
export class MemoryBigStore implements BigFileStore {
  readonly files = new Map<string, Uint8Array[]>();
  readonly scratches = new Map<string, Uint8Array>();

  supported(): boolean {
    return true;
  }

  segments(id: string): Promise<number[]> {
    return Promise.resolve((this.files.get(id) ?? []).map((s) => s.length));
  }

  open(id: string, index: number, keepBytes: number): Promise<SegmentWriter> {
    const segments = this.files.get(id) ?? [];
    if (index > segments.length) throw new Error('segments must be written in order');
    const kept = (segments[index] ?? new Uint8Array()).slice(0, keepBytes);
    let pending: Uint8Array[] = [kept];
    return Promise.resolve({
      write: (data) => {
        pending.push(data.slice());
        return Promise.resolve();
      },
      close: () => {
        const list = this.files.get(id) ?? [];
        list[index] = concat(pending);
        this.files.set(id, list);
        pending = [];
        return Promise.resolve();
      },
      abort: () => {
        pending = [];
        return Promise.resolve();
      },
    });
  }

  dropFrom(id: string, index: number): Promise<void> {
    const list = this.files.get(id);
    if (list) {
      list.length = Math.min(list.length, index);
      if (list.length === 0) this.files.delete(id);
    }
    return Promise.resolve();
  }

  blob(id: string): Promise<Blob> {
    return Promise.resolve(new Blob((this.files.get(id) ?? []) as Uint8Array<ArrayBuffer>[]));
  }

  delete(id: string): Promise<void> {
    this.files.delete(id);
    return Promise.resolve();
  }

  list(): Promise<string[]> {
    return Promise.resolve([...this.files.keys()]);
  }

  scratch(name: string) {
    const parts: Uint8Array[] = [];
    return Promise.resolve({
      writer: {
        write: (data: Uint8Array) => {
          parts.push(data.slice());
          return Promise.resolve();
        },
        close: () => {
          this.scratches.set(name, concat(parts));
          return Promise.resolve();
        },
        abort: () => Promise.resolve(),
      },
      file: () =>
        Promise.resolve(
          new File(
            [(this.scratches.get(name) ?? new Uint8Array()) as Uint8Array<ArrayBuffer>],
            name,
          ),
        ),
      remove: () => {
        this.scratches.delete(name);
        return Promise.resolve();
      },
    });
  }
}

function concat(parts: Uint8Array[]): Uint8Array {
  const out = new Uint8Array(parts.reduce((sum, p) => sum + p.length, 0));
  let offset = 0;
  for (const part of parts) {
    out.set(part, offset);
    offset += part.length;
  }
  return out;
}
