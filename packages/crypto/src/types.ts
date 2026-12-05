/**
 * The `CryptoProvider` interface (ADR 0003; drafted in Phase 2, final since Phase 4).
 * Everything above the crypto package talks to this interface only, never to vodozemac or
 * generated bindings. Every implementation must pass `runCryptoConformance`.
 *
 * Keys and signatures are unpadded base64 strings (as vodozemac encodes them); message
 * bodies and plaintext are bytes. Every stateful object must be pickled (encrypted with a
 * 32-byte pickle key) before it is stored, and disposed when no longer needed.
 *
 * Later phases extend it by adding members only: the account identity signing key
 * (Phase 6) and attachment stream encryption with SHA-256 (Phase 14, ADR 0004).
 */

/** A device's public identity keys (base64). */
export interface IdentityKeys {
  curve25519: string;
  ed25519: string;
}

/** A public one-time or fallback key (Curve25519, base64) with its key ID. */
export interface OneTimeKey {
  keyId: string;
  publicKey: string;
}

export type OlmMessageType = 'prekey' | 'normal';

/** An encrypted Olm message as carried inside an envelope. */
export interface OlmCiphertext {
  type: OlmMessageType;
  body: Uint8Array;
}

export interface Disposable {
  /** Frees the underlying WASM/native memory. The object is unusable afterwards. */
  dispose(): void;
}

/** A device's long-term Olm identity plus its one-time and fallback keys. */
export interface OlmAccount extends Disposable {
  identityKeys(): IdentityKeys;
  /** Ed25519 signature over `message`, base64. */
  sign(message: Uint8Array): string;
  /** How many unpublished one-time keys to keep on the server. */
  maxNumberOfOneTimeKeys(): number;
  generateOneTimeKeys(count: number): void;
  /** Unpublished one-time keys, sorted by key ID. */
  oneTimeKeys(): OneTimeKey[];
  markKeysAsPublished(): void;
  generateFallbackKey(): void;
  fallbackKey(): OneTimeKey | undefined;
  createOutboundSession(theirIdentityKey: string, theirOneTimeKey: string): OlmSession;
  /** Consumes the one-time key; the same pre-key message cannot open a second session. */
  createInboundSession(
    theirIdentityKey: string,
    message: OlmCiphertext,
  ): { session: OlmSession; plaintext: Uint8Array };
  pickle(pickleKey: Uint8Array): string;
}

/** One Olm (Double Ratchet) session with one remote device. */
export interface OlmSession extends Disposable {
  sessionId(): string;
  /** False until the peer replies; until then `encrypt` produces pre-key messages. */
  hasReceivedMessage(): boolean;
  encrypt(plaintext: Uint8Array): OlmCiphertext;
  /** Throws on tampering or replay (message keys are single-use). */
  decrypt(message: OlmCiphertext): Uint8Array;
  pickle(pickleKey: Uint8Array): string;
}

/** The sending side of a Megolm group session. */
export interface MegolmOutboundSession extends Disposable {
  sessionId(): string;
  /** Signed session key at the current index (base64). Secret: share only over Olm. */
  sessionKey(): string;
  messageIndex(): number;
  encrypt(plaintext: Uint8Array): Uint8Array;
  pickle(pickleKey: Uint8Array): string;
}

/** The receiving side of a Megolm group session. */
export interface MegolmInboundSession extends Disposable {
  sessionId(): string;
  firstKnownIndex(): number;
  /**
   * Megolm does not reject replays itself: callers must reject a
   * (sessionId, messageIndex) pair they have already accepted.
   */
  decrypt(message: Uint8Array): { plaintext: Uint8Array; messageIndex: number };
  /** Exported key from `index` onwards (base64), or undefined if unreachable. */
  exportAt(index: number): string | undefined;
  pickle(pickleKey: Uint8Array): string;
}

/**
 * The account identity key (ADR 0003): one Ed25519 key per account, made on the primary
 * phone and separate from every device's Olm account. It signs device certificates.
 */
export interface SigningKey extends Disposable {
  /** Ed25519 public key (base64). */
  publicKey(): string;
  /** Ed25519 signature over `message` (base64). */
  sign(message: Uint8Array): string;
  /**
   * The secret key (base64). Secret: keep it only in device secure storage or the
   * encrypted backup; never log or upload it.
   */
  exportSecret(): string;
}

/** Hashes an attachment's encryption produced, for its manifest (ADR 0004). */
export interface AttachmentDigests {
  chunkCount: number;
  plaintextSize: number;
  ciphertextSize: number;
  /** SHA-256 over all ciphertext chunks in order. */
  ciphertextSha256: Uint8Array;
  /** SHA-256 of the concatenated per-chunk SHA-256s. */
  chunkHashListSha256: Uint8Array;
}

/**
 * Encrypts one attachment with XChaCha20-Poly1305 STREAM (ADR 0004), chunk by chunk in order:
 * 64 KiB of plaintext per chunk, the last one shorter (possibly empty) and flagged.
 */
export interface AttachmentEncryptor extends Disposable {
  encryptChunk(
    plaintext: Uint8Array,
    last: boolean,
  ): { ciphertext: Uint8Array; sha256: Uint8Array };
  /** After the last chunk. */
  finish(): AttachmentDigests;
}

/** Incremental SHA-256. */
export interface Sha256Hasher extends Disposable {
  update(data: Uint8Array): void;
  /** The digest of everything so far (more may follow). */
  digest(): Uint8Array;
}

export interface CryptoProvider {
  /** Implementation name and version, e.g. for diagnostics. */
  readonly implementation: string;

  createAccount(): OlmAccount;
  restoreAccount(pickle: string, pickleKey: Uint8Array): OlmAccount;
  restoreSession(pickle: string, pickleKey: Uint8Array): OlmSession;
  /** The session a pre-key message belongs to, to route repeats to an existing session. */
  prekeyMessageSessionId(message: OlmCiphertext): string;

  createOutboundGroupSession(): MegolmOutboundSession;
  restoreOutboundGroupSession(pickle: string, pickleKey: Uint8Array): MegolmOutboundSession;
  /** From a signed session key received over Olm. */
  createInboundGroupSession(sessionKey: string): MegolmInboundSession;
  /** From an exported key (`exportAt`), e.g. for a member who joins later. */
  importInboundGroupSession(exportedKey: string): MegolmInboundSession;
  restoreInboundGroupSession(pickle: string, pickleKey: Uint8Array): MegolmInboundSession;

  /** A new account identity key (Phase 6). */
  createSigningKey(): SigningKey;
  /** From `SigningKey.exportSecret()` output. */
  restoreSigningKey(secret: string): SigningKey;

  /** Strict Ed25519 verification; returns false for a bad signature or malformed input. */
  verifyEd25519(publicKey: string, message: Uint8Array, signature: string): boolean;

  /** Attachments (Phase 14): a 32-byte random key and a 19-byte random nonce prefix per file. */
  createAttachmentEncryptor(key: Uint8Array, noncePrefix: Uint8Array): AttachmentEncryptor;
  /**
   * Encrypts chunk `index` alone (ADR 0056): the same bytes the encryptor gives for that index,
   * so a sender re-creates chunks from the original file. Check `sha256` against the committed
   * chunk hash before sending: a changed plaintext must never leave under the same nonce.
   */
  encryptAttachmentChunk(
    key: Uint8Array,
    noncePrefix: Uint8Array,
    index: number,
    last: boolean,
    plaintext: Uint8Array,
  ): { ciphertext: Uint8Array; sha256: Uint8Array };
  /** Decrypts chunk `index` alone; `last` exactly for the final chunk. Throws if it fails. */
  decryptAttachmentChunk(
    key: Uint8Array,
    noncePrefix: Uint8Array,
    index: number,
    last: boolean,
    ciphertext: Uint8Array,
  ): Uint8Array;
  sha256(data: Uint8Array): Uint8Array;
  createSha256(): Sha256Hasher;

  /**
   * Backups (Phase 19, ADR 0022): Argon2id (v0x13) of `secret` (the recovery phrase's
   * entropy) with `salt`, 32 bytes out. Throws for out-of-range parameters (memory at most
   * 1 GiB, 1–16 passes, 1–8 lanes, a salt of 16–64 bytes). Slow by design: seconds on a phone.
   */
  deriveBackupKey(secret: Uint8Array, salt: Uint8Array, params: BackupKdfParams): Uint8Array;
}

/** Argon2id cost parameters, as a backup header stores them. */
export interface BackupKdfParams {
  memoryKib: number;
  iterations: number;
  parallelism: number;
}
