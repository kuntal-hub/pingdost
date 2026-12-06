/**
 * What a direct file transfer runs on (ADR 0056): a `Pipe` that carries `DirectFrame` bytes
 * (a WebRTC data channel or a Wi-Fi Direct socket), the sender's `FileSource` and the
 * receiver's `FileSink`. Platforms bring the IO; this package brings the protocol.
 */
import type { FileTransferReason } from '@pingdost/protocol';

/** One reliable, ordered, message-framed connection between the two devices. */
export interface Pipe {
  /** Queues one frame. Throws once the pipe is closed. */
  send(frame: Uint8Array): void;
  /** Bytes queued and not yet handed to the network. */
  readonly bufferedAmount: number;
  /** Resolves once `bufferedAmount` is at most `bytes` (or the pipe closed). */
  drained(bytes: number): Promise<void>;
  onFrame(listener: (frame: Uint8Array) => void): () => void;
  onClose(listener: () => void): () => void;
  readonly closed: boolean;
  close(): void;
  /**
   * Stop reading from the network while the consumer has this much queued (`FrameReader` calls
   * it), so the sender is held back by the transport's own flow control instead of filling
   * memory here. Optional: data channels deliver regardless.
   */
  pauseReading?(paused: boolean): void;
}

/** The sender's side of one file: its committed chunk hashes and its ciphertext chunks. */
export interface FileSource {
  readonly chunkCount: number;
  readonly ciphertextSize: number;
  /** The per-chunk ciphertext SHA-256s, concatenated (32 bytes each). */
  chunkHashes(): Promise<Uint8Array>;
  /** Chunk `index`'s ciphertext. Throws `TransferError('file_changed')` if it can't be made. */
  readChunk(index: number): Promise<Uint8Array>;
}

/** The receiver's copy: chunks arrive in order and are appended. */
export interface FileSink {
  /** Chunks already stored, from the start (a pull resumes after them). */
  have(): Promise<number>;
  /** Stores chunk `index` (always `have()`'s value at the time: in order). */
  write(index: number, ciphertext: Uint8Array): Promise<void>;
  /** Every chunk is stored and checked against the hash list. */
  finish(): Promise<void>;
}

export type TransferFailure =
  /** The source device is not online (the server answered RECIPIENT_OFFLINE). */
  | 'source_offline'
  /** No connection could be made in time (and none through a relay where allowed). */
  | 'no_route'
  /** The connection dropped and the resumes ran out. */
  | 'lost'
  /** The other side sent something that does not match the manifest. */
  | 'invalid'
  /** The source refused, or stopped, for the reason in `TransferError.reason`. */
  | 'refused'
  | 'cancelled';

export class TransferError extends Error {
  /** A BUSY refusal: when to ask again. */
  retryAfterMs: number | undefined;

  constructor(
    readonly code: TransferFailure,
    readonly reason?: FileTransferReason,
    message = reason ? `${code}: ${reason}` : code,
  ) {
    super(message);
    this.name = 'TransferError';
  }
}

/** `SHA-256(data)`, from the crypto provider. */
export type Sha256 = (data: Uint8Array) => Uint8Array;
