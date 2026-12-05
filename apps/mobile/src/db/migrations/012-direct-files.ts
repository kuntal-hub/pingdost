// Migration 012: direct files (Phase 50, ADR 0056). `direct_offers` is one row per file this
// phone serves to other devices: from its vault copy (files under 100 MB) or from the original
// it was picked from (`source_uri`, re-encrypted per chunk; no copy). `chunk_hashes` is the
// committed list of per-chunk ciphertext SHA-256s (32 bytes each) the pulls are checked against.
// Rows of `attachments` for these files carry `via = 'direct'` (a value, no schema change).
export const DIRECT_FILES_SCHEMA = `
  CREATE TABLE direct_offers (
    attachment_id TEXT PRIMARY KEY NOT NULL,
    message_id TEXT NOT NULL,
    conversation_id TEXT NOT NULL,
    plaintext_size INTEGER NOT NULL,
    source TEXT NOT NULL,
    source_uri TEXT,
    chunk_hashes BLOB NOT NULL,
    allowed_devices TEXT NOT NULL,
    done_devices TEXT NOT NULL DEFAULT '[]',
    expires_at INTEGER NOT NULL,
    stopped INTEGER NOT NULL DEFAULT 0,
    created_at INTEGER NOT NULL
  ) STRICT;
  CREATE INDEX direct_offers_by_message ON direct_offers (message_id);
`;
