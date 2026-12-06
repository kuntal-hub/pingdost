// Migration 015: starred messages (CHANGES 2026-12-06). Kept on this phone only, like "delete
// for me"; a star whose message is gone (deleted, cleared, its chat deleted) is dropped when the
// app next reads them.
export const STARRED_SCHEMA = `
  CREATE TABLE starred_messages (
    message_id TEXT PRIMARY KEY NOT NULL,
    conversation_id TEXT NOT NULL,
    starred_at INTEGER NOT NULL
  ) STRICT;
  CREATE INDEX starred_messages_by_conversation ON starred_messages (conversation_id);
`;
