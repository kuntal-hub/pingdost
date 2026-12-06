/**
 * The pull protocol on one pipe (ADR 0056 §3):
 *
 *   receiver → want{attachment, from}
 *   source   → hashes… (the whole chunk-hash list, checked against the manifest)
 *   source   → chunk{from}, chunk{from+1}, … (in order, each checked against its hash)
 *   receiver → done
 *
 * Either side may send `stop{reason}`. A pipe that closes early fails the transfer as `lost`;
 * the receiver resumes with a new pull from the first chunk it lacks.
 */
import { CIPHERTEXT_CHUNK_SIZE } from '@pingdost/attachments';
import {
  create,
  decodeDirectFrame,
  DIRECT_HASHES_PER_FRAME,
  DIRECT_PART_BYTES,
  DirectFrameSchema,
  encodeDirectFrame,
  FILE_TRANSFER_REASONS,
  fileTransferReasonName,
  bytesToUuid,
  uuidToBytes,
  type DirectFrame,
  type FileTransferReason,
  type MessageInitShape,
} from '@pingdost/protocol';

import { bytesEqual, concatBytes } from './bytes';
import { TransferError, type FileSink, type FileSource, type Pipe, type Sha256 } from './types';

/** Queued bytes above which the sender waits for the pipe to drain. */
export const PIPE_HIGH_WATER = 1_048_576;
/** How long either side waits for the other's next frame before giving up. */
export const FRAME_TIMEOUT_MS = 30_000;
/**
 * Received bytes a `FrameReader` holds before it asks the pipe to stop reading. Without it a
 * receiver that stores slower than the link takes in (a 1 GB pull over Wi-Fi Direct: 2.5 MB/s
 * in, 1.1 MB/s stored) filled memory, and the sender, done early, gave up waiting for `done`.
 */
export const READ_AHEAD_BYTES = 4 * 1_048_576;
/**
 * Chunks (64 KiB each) a sender may have out beyond the receiver's last ack: 8 MiB. Found on
 * two phones and a browser: over a LAN the browser sent 157 MB in a minute, the phone queued
 * it all in memory (a data channel can't be paused), stored it at 1.3 MB/s, and the browser
 * gave up waiting for `done` long before it came.
 */
export const ACK_WINDOW_CHUNKS = 128;
/** The receiver acks (`want` from its next chunk) after every this many stored chunks. */
export const ACK_EVERY_CHUNKS = 16;
/** How often the receiver repeats its opening `want` until the source answers. */
export const WANT_REPEAT_MS = 2_000;

type FrameBody = MessageInitShape<typeof DirectFrameSchema>['frame'];

function send(pipe: Pipe, frame: FrameBody): void {
  pipe.send(encodeDirectFrame(create(DirectFrameSchema, { frame })));
}

/**
 * Resolves once the other side closed the pipe, or after `ms`. Closing a data channel drops
 * what is still in flight, so the side that sent the last word (`done`, `stop`) lets the other
 * side hang up first.
 */
export function closedWithin(pipe: Pipe, ms: number): Promise<void> {
  if (pipe.closed) return Promise.resolve();
  return new Promise((resolve) => {
    const timer = setTimeout(finish, ms);
    const off = pipe.onClose(finish);
    function finish() {
      clearTimeout(timer);
      off();
      resolve();
    }
  });
}

export function sendStop(pipe: Pipe, reason: FileTransferReason): void {
  if (pipe.closed) return;
  try {
    send(pipe, { case: 'stop', value: { reason: FILE_TRANSFER_REASONS[reason] } });
  } catch {
    // Closed meanwhile: nothing to tell.
  }
}

/** Frames in arrival order; `next()` rejects once the pipe closes or a frame is malformed. */
export class FrameReader {
  readonly #queue: { frame: DirectFrame; size: number }[] = [];
  #queued = 0;
  #paused = false;
  #waiter: { resolve: (frame: DirectFrame) => void; reject: (error: Error) => void } | undefined;
  #error: TransferError | undefined;
  readonly #off: (() => void)[];

  constructor(private readonly pipe: Pipe) {
    this.#off = [
      pipe.onFrame((bytes) => {
        let frame: DirectFrame;
        try {
          frame = decodeDirectFrame(bytes);
        } catch {
          this.#fail(new TransferError('invalid', undefined, 'malformed frame'));
          return;
        }
        if (this.#waiter) {
          const waiter = this.#waiter;
          this.#waiter = undefined;
          waiter.resolve(frame);
        } else {
          this.#queue.push({ frame, size: bytes.length });
          this.#queued += bytes.length;
          if (!this.#paused && this.#queued > READ_AHEAD_BYTES) {
            // Hashing and storing are slower than the link: let the transport hold the sender.
            this.#paused = true;
            pipe.pauseReading?.(true);
          }
        }
      }),
      pipe.onClose(() => this.#fail(new TransferError('lost'))),
    ];
    if (pipe.closed) this.#fail(new TransferError('lost'));
  }

  #fail(error: TransferError): void {
    this.#error ??= error;
    const waiter = this.#waiter;
    this.#waiter = undefined;
    waiter?.reject(this.#error);
  }

  next(timeoutMs = FRAME_TIMEOUT_MS): Promise<DirectFrame> {
    const queued = this.#queue.shift();
    if (queued) {
      this.#queued -= queued.size;
      if (this.#paused && this.#queued <= READ_AHEAD_BYTES / 2) {
        this.#paused = false;
        this.pipe.pauseReading?.(false);
      }
      return Promise.resolve(queued.frame);
    }
    if (this.#error) return Promise.reject(this.#error);
    return new Promise<DirectFrame>((resolve, reject) => {
      const timer = setTimeout(() => {
        this.#waiter = undefined;
        reject(new TransferError('lost', undefined, 'the other side went quiet'));
      }, timeoutMs);
      this.#waiter = {
        resolve: (frame) => {
          clearTimeout(timer);
          resolve(frame);
        },
        reject: (error) => {
          clearTimeout(timer);
          reject(error);
        },
      };
    });
  }

  dispose(): void {
    for (const off of this.#off.splice(0)) off();
    if (this.#paused) {
      this.#paused = false;
      this.pipe.pauseReading?.(false);
    }
  }
}

/** Turns a `stop` frame into the error it means. */
function stopped(frame: DirectFrame): TransferError | undefined {
  if (frame.frame.case !== 'stop') return undefined;
  const reason = fileTransferReasonName(frame.frame.value.reason);
  return reason === 'cancelled'
    ? new TransferError('cancelled', reason)
    : new TransferError('refused', reason ?? 'failed');
}

export interface ServeOptions {
  attachmentId: string;
  source: FileSource;
  /** Ciphertext bytes handed to the pipe so far (this pull only). */
  onProgress?: (sentBytes: number) => void;
  signal?: AbortSignal;
}

/**
 * Serves one pull on `pipe`. Resolves once the receiver confirmed the whole file (`done`);
 * throws `TransferError` otherwise. The caller closes the pipe.
 */
export async function serveFile(pipe: Pipe, options: ServeOptions): Promise<void> {
  const { source } = options;
  const reader = new FrameReader(pipe);
  try {
    const first = await reader.next();
    const stop = stopped(first);
    if (stop) throw stop;
    if (first.frame.case !== 'want') throw new TransferError('invalid', undefined, 'expected want');
    const want = first.frame.value;
    if (bytesToUuid(want.attachmentId) !== options.attachmentId) {
      sendStop(pipe, 'not_found');
      throw new TransferError('refused', 'not_found');
    }
    // `fromIndex === chunkCount`: the receiver stored every chunk, but its `done` never arrived
    // (the connection went first). Only the hashes and its `done` are left.
    if (want.fromIndex > source.chunkCount) {
      sendStop(pipe, 'failed');
      throw new TransferError('invalid', undefined, 'want beyond the last chunk');
    }
    let acked = want.fromIndex;
    /** The receiver's next word: an ack (`want` with the chunks it stored) or `done`. */
    const nextWord = async (): Promise<'ack' | 'done'> => {
      const frame = await reader.next();
      const stop = stopped(frame);
      if (stop) throw stop;
      if (frame.frame.case === 'done') return 'done';
      if (
        frame.frame.case === 'want' &&
        bytesToUuid(frame.frame.value.attachmentId) === options.attachmentId
      ) {
        acked = Math.max(acked, frame.frame.value.fromIndex);
        return 'ack';
      }
      throw new TransferError('invalid', undefined, 'expected an ack or done');
    };

    const hashes = await source.chunkHashes();
    const per = DIRECT_HASHES_PER_FRAME * 32;
    for (let offset = 0; offset < hashes.length; offset += per) {
      send(pipe, {
        case: 'hashes',
        value: {
          firstIndex: offset / 32,
          sha256s: hashes.subarray(offset, offset + per),
          last: offset + per >= hashes.length,
        },
      });
      await pipe.drained(PIPE_HIGH_WATER);
    }

    let sent = 0;
    for (let index = want.fromIndex; index < source.chunkCount; index++) {
      if (options.signal?.aborted) {
        sendStop(pipe, 'stopped');
        throw new TransferError('cancelled');
      }
      // Never more than a window ahead of what the receiver stored: a phone that stores slower
      // than the link brings would otherwise queue the rest in memory, and this side, done
      // early, would give up waiting for its `done`.
      while (index - acked >= ACK_WINDOW_CHUNKS) {
        if ((await nextWord()) === 'done') {
          throw new TransferError('invalid', undefined, 'done before the last chunk');
        }
      }
      let data: Uint8Array;
      try {
        data = await source.readChunk(index);
      } catch (error) {
        const reason =
          error instanceof TransferError && error.reason ? error.reason : 'file_changed';
        sendStop(pipe, reason);
        throw error instanceof TransferError ? error : new TransferError('refused', reason);
      }
      if (pipe.closed) throw new TransferError('lost');
      for (let offset = 0; offset < data.length; offset += DIRECT_PART_BYTES) {
        send(pipe, {
          case: 'chunk',
          value: { index, offset, data: data.subarray(offset, offset + DIRECT_PART_BYTES) },
        });
      }
      sent += data.length;
      options.onProgress?.(sent);
      if (pipe.bufferedAmount > PIPE_HIGH_WATER) await pipe.drained(PIPE_HIGH_WATER / 2);
    }

    // The receiver confirms after checking the last chunk; its acks show it is still storing.
    while ((await nextWord()) !== 'done');
  } finally {
    reader.dispose();
  }
}

export interface FetchOptions {
  attachmentId: string;
  chunkCount: number;
  ciphertextSize: number;
  chunkHashListSha256: Uint8Array;
  sink: FileSink;
  sha256: Sha256;
  /** Ciphertext bytes stored so far, of `ciphertextSize` (earlier pulls included). */
  onProgress?: (storedBytes: number) => void;
  signal?: AbortSignal;
}

/** Bytes of ciphertext in the first `chunks` chunks of a file. */
export function storedBytes(chunks: number, ciphertextSize: number): number {
  return Math.min(chunks * CIPHERTEXT_CHUNK_SIZE, ciphertextSize);
}

/**
 * Pulls one file on `pipe` into `sink`, resuming after the chunks it has. Resolves once every
 * chunk is stored, checked and confirmed to the source; throws `TransferError` otherwise.
 */
export async function fetchFile(pipe: Pipe, options: FetchOptions): Promise<void> {
  const { sink, chunkCount } = options;
  const reader = new FrameReader(pipe);
  const abort = () => sendStop(pipe, 'cancelled');
  options.signal?.addEventListener('abort', abort);
  try {
    const from = await sink.have();
    const want = () =>
      send(pipe, {
        case: 'want',
        value: { attachmentId: uuidToBytes(options.attachmentId), fromIndex: from },
      });
    want();
    // Said again until the source answers: react-native-webrtc on Android drops a message that
    // reaches a channel the other side opened before its app knows the channel (found with a
    // browser pulling from a phone over a LAN). The source takes a repeat as an ack.
    const again = setInterval(() => {
      if (!pipe.closed) want();
    }, WANT_REPEAT_MS);

    // The hash list, in order, then checked as a whole against the manifest.
    const parts: Uint8Array[] = [];
    let expected = 0;
    for (;;) {
      const frame = await reader.next().finally(() => clearInterval(again));
      const stop = stopped(frame);
      if (stop) throw stop;
      if (frame.frame.case !== 'hashes' || frame.frame.value.firstIndex !== expected) {
        sendStop(pipe, 'failed');
        throw new TransferError('invalid', undefined, 'hash list out of order');
      }
      parts.push(frame.frame.value.sha256s);
      expected += frame.frame.value.sha256s.length / 32;
      if (expected > chunkCount) break;
      if (frame.frame.value.last) break;
    }
    const list = concatBytes(parts);
    if (
      list.length !== chunkCount * 32 ||
      !bytesEqual(options.sha256(list), options.chunkHashListSha256)
    ) {
      sendStop(pipe, 'failed');
      throw new TransferError('invalid', undefined, 'hash list does not match the manifest');
    }

    let stored = storedBytes(from, options.ciphertextSize);
    for (let index = from; index < chunkCount; index++) {
      // The chunk's size is known from the file's: every chunk is whole but the last.
      const size =
        storedBytes(index + 1, options.ciphertextSize) - storedBytes(index, options.ciphertextSize);
      const data = new Uint8Array(size);
      for (let filled = 0; filled < size;) {
        if (options.signal?.aborted) throw new TransferError('cancelled');
        const frame = await reader.next();
        const stop = stopped(frame);
        if (stop) throw stop;
        const part = frame.frame.case === 'chunk' ? frame.frame.value : undefined;
        if (
          part?.index !== index ||
          part.offset !== filled ||
          part.data.length === 0 ||
          filled + part.data.length > size
        ) {
          sendStop(pipe, 'failed');
          throw new TransferError('invalid', undefined, 'chunk out of order');
        }
        data.set(part.data, filled);
        filled += part.data.length;
      }
      if (!bytesEqual(options.sha256(data), list.subarray(index * 32, index * 32 + 32))) {
        sendStop(pipe, 'failed');
        throw new TransferError('invalid', undefined, `chunk ${index} does not match its hash`);
      }
      await sink.write(index, data);
      stored += data.length;
      options.onProgress?.(stored);
      // The ack the sender's window waits for (a `want` from the next chunk on).
      if ((index + 1 - from) % ACK_EVERY_CHUNKS === 0 && index + 1 < chunkCount && !pipe.closed) {
        send(pipe, {
          case: 'want',
          value: { attachmentId: uuidToBytes(options.attachmentId), fromIndex: index + 1 },
        });
      }
    }
    await sink.finish();
    send(pipe, { case: 'done', value: { attachmentId: uuidToBytes(options.attachmentId) } });
    // Let `done` leave before the caller closes the pipe.
    await pipe.drained(0);
  } finally {
    options.signal?.removeEventListener('abort', abort);
    reader.dispose();
  }
}
