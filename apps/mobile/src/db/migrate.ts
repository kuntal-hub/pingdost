// Ordered SQL migrations keyed on `PRAGMA user_version` (ARCHITECTURE A6). Each runs in its
// own transaction together with the version bump, so a failure leaves the database at the
// previous version. Migration 002 adds the chat tables (Phase 10), 003 the chat features and
// the search index (Phase 11), 004 the group tables (Phase 13), 005 attachment messages
// (Phase 14), 006 local attachment files and searchable captions (Phase 15), 007 the path of
// each delivery (Phase 22), 008 the mesh relay store and relay counts (Phase 23), 009 files over
// the mesh (Phase 24), 010 forwarded messages (Phase 39), 011 games (Phase 42), 012 direct
// files (Phase 50), 013 which direct offers went over Wi-Fi Direct (Phase 52), 014 where a
// received file was saved in the PingDost folder, 015 starred messages.
//
// The transaction is `BEGIN IMMEDIATE` on the same connection, never expo-sqlite's
// `withExclusiveTransactionAsync`: that opens a second connection which has no SQLCipher
// key, so every statement on it fails with "file is not a database" (ADR 0005).

import { CHAT_SCHEMA } from './migrations/002-chat';
import { CHAT_FEATURES_SCHEMA } from './migrations/003-chat-features';
import { GROUPS_SCHEMA } from './migrations/004-groups';
import { ATTACHMENTS_SCHEMA } from './migrations/005-attachments';
import { ATTACHMENT_FILES_SCHEMA } from './migrations/006-attachment-files';
import { NEARBY_SCHEMA } from './migrations/007-nearby';
import { MESH_RELAY_SCHEMA } from './migrations/008-mesh-relay';
import { MESH_FILES_SCHEMA } from './migrations/009-mesh-files';
import { FORWARDED_SCHEMA } from './migrations/010-forwarded';
import { GAMES_SCHEMA } from './migrations/011-games';
import { DIRECT_FILES_SCHEMA } from './migrations/012-direct-files';
import { NEARBY_OFFERS_SCHEMA } from './migrations/013-nearby-offers';
import { SAVED_FILES_SCHEMA } from './migrations/014-saved-files';
import { STARRED_SCHEMA } from './migrations/015-starred';
import { AVATARS_ON_SERVER_SCHEMA } from './migrations/016-avatars-on-server';

export interface Migration {
  version: number;
  name: string;
  sql: string;
}

export const migrations: readonly Migration[] = [
  {
    version: 1,
    name: '001_local_settings_and_crypto_store',
    sql: `
      CREATE TABLE local_settings (
        key TEXT PRIMARY KEY NOT NULL,
        value TEXT NOT NULL
      ) STRICT;
      CREATE TABLE crypto_store (
        id TEXT PRIMARY KEY NOT NULL,
        kind TEXT NOT NULL,
        pickle BLOB NOT NULL,
        updated_at INTEGER NOT NULL
      ) STRICT;
    `,
  },
  { version: 2, name: '002_chat', sql: CHAT_SCHEMA },
  { version: 3, name: '003_chat_features', sql: CHAT_FEATURES_SCHEMA },
  { version: 4, name: '004_groups', sql: GROUPS_SCHEMA },
  { version: 5, name: '005_attachments', sql: ATTACHMENTS_SCHEMA },
  { version: 6, name: '006_attachment_files', sql: ATTACHMENT_FILES_SCHEMA },
  { version: 7, name: '007_nearby', sql: NEARBY_SCHEMA },
  { version: 8, name: '008_mesh_relay', sql: MESH_RELAY_SCHEMA },
  { version: 9, name: '009_mesh_files', sql: MESH_FILES_SCHEMA },
  { version: 10, name: '010_forwarded', sql: FORWARDED_SCHEMA },
  { version: 11, name: '011_games', sql: GAMES_SCHEMA },
  { version: 12, name: '012_direct_files', sql: DIRECT_FILES_SCHEMA },
  { version: 13, name: '013_nearby_offers', sql: NEARBY_OFFERS_SCHEMA },
  { version: 14, name: '014_saved_files', sql: SAVED_FILES_SCHEMA },
  { version: 15, name: '015_starred', sql: STARRED_SCHEMA },
  { version: 16, name: '016_avatars_on_server', sql: AVATARS_ON_SERVER_SCHEMA },
];

/** The subset of `SQLiteDatabase` the runner needs (keeps it testable without native code). */
export interface MigratableDatabase {
  getFirstAsync<T>(source: string): Promise<T | null>;
  execAsync(source: string): Promise<void>;
}

/** Applies pending migrations in order and returns the resulting schema version. */
export async function migrate(
  db: MigratableDatabase,
  all: readonly Migration[] = migrations,
): Promise<number> {
  const versions = all.map((migration) => migration.version);
  if (versions.some((version, index) => version !== index + 1)) {
    throw new Error('migration versions must be 1, 2, 3, … in order');
  }
  const row = await db.getFirstAsync<{ user_version: number }>('PRAGMA user_version');
  let current = row?.user_version ?? 0;
  if (current > all.length) {
    throw new Error(`database schema ${current} is newer than this app (${all.length})`);
  }
  for (const migration of all.slice(current)) {
    await db.execAsync('BEGIN IMMEDIATE');
    try {
      await db.execAsync(migration.sql);
      await db.execAsync(`PRAGMA user_version = ${migration.version}`);
      await db.execAsync('COMMIT');
    } catch (error) {
      await db.execAsync('ROLLBACK');
      throw error;
    }
    current = migration.version;
  }
  return current;
}
