// Starred messages (CHANGES 2026-12-06): migration 015's `starred_messages`, kept on this phone
// only, and an in-memory copy the screens read (a bubble's star, the Starred lists). A star goes
// with its message: deleted for me, cleared, or its chat deleted.
import { useMemo } from 'react';
import { create } from 'zustand';

import { starrable, type StarredEntry } from '@pingdost/chat-core';
import type { MessageEngine, MessageRecord } from '@pingdost/message-engine';

import type { SqlDatabase } from './sqlite-store';

interface Row {
  message_id: string;
  conversation_id: string;
  starred_at: number;
}

const inList = (count: number) => Array.from({ length: count }, () => '?').join(', ');

export class StarRepo {
  constructor(
    private readonly db: SqlDatabase,
    private readonly serialize: <T>(work: () => Promise<T>) => Promise<T> = (work) => work(),
  ) {}

  /** Every star whose message is still on this phone, newest star first. */
  async all(): Promise<StarredEntry[]> {
    const rows = await this.db.getAllAsync<Row>(
      `SELECT s.* FROM starred_messages s JOIN messages m ON m.message_id = s.message_id
       ORDER BY s.starred_at DESC`,
      [],
    );
    return rows.map((r) => ({
      messageId: r.message_id,
      conversationId: r.conversation_id,
      starredAt: r.starred_at,
    }));
  }

  add(entries: readonly StarredEntry[]): Promise<void> {
    if (entries.length === 0) return Promise.resolve();
    return this.serialize(async () => {
      for (const e of entries) {
        await this.db.runAsync(
          `INSERT INTO starred_messages (message_id, conversation_id, starred_at) VALUES (?, ?, ?)
           ON CONFLICT (message_id) DO NOTHING`,
          [e.messageId, e.conversationId, e.starredAt],
        );
      }
    });
  }

  remove(messageIds: readonly string[]): Promise<void> {
    if (messageIds.length === 0) return Promise.resolve();
    return this.serialize(async () => {
      // In slices: SQLite caps the parameters of one statement.
      for (let i = 0; i < messageIds.length; i += 500) {
        const slice = messageIds.slice(i, i + 500);
        await this.db.runAsync(
          `DELETE FROM starred_messages WHERE message_id IN (${inList(slice.length)})`,
          [...slice],
        );
      }
    });
  }

  /** Drops stars whose message is gone (e.g. its chat was deleted). */
  prune(): Promise<void> {
    return this.serialize(async () => {
      await this.db.runAsync(
        `DELETE FROM starred_messages
         WHERE message_id NOT IN (SELECT message_id FROM messages)`,
        [],
      );
    });
  }
}

interface StarsState {
  byId: Readonly<Record<string, StarredEntry>>;
}

export const useStars = create<StarsState>()(() => ({ byId: {} }));

let repo: StarRepo | undefined;

function forget(messageIds: readonly string[]): void {
  const current = useStars.getState().byId;
  const known = messageIds.filter((id) => current[id] !== undefined);
  if (known.length === 0) return;
  const byId = { ...current };
  for (const id of known) delete byId[id];
  useStars.setState({ byId });
  void repo?.remove(known).catch(() => undefined);
}

/** Reads the stars and follows deletions; returns the stop. */
export function startStars(next: StarRepo, engine: MessageEngine): () => void {
  repo = next;
  void (async () => {
    await next.prune();
    const entries = await next.all();
    if (repo !== next) return;
    useStars.setState({ byId: Object.fromEntries(entries.map((e) => [e.messageId, e])) });
  })().catch(() => undefined);
  const unsubscribe = engine.subscribeAll((_conversationId, event) => {
    if (event.type === 'removed') forget(event.messageIds);
  });
  return () => {
    unsubscribe();
    if (repo === next) repo = undefined;
    useStars.setState({ byId: {} });
  };
}

/** Stars or unstars these messages (notices and deleted ones are skipped). */
export function setStarred(messages: readonly MessageRecord[], on: boolean): void {
  if (!on) {
    forget(messages.map((m) => m.messageId));
    return;
  }
  const current = useStars.getState().byId;
  const now = Date.now();
  const added = messages
    .filter((m) => starrable(m) && current[m.messageId] === undefined)
    .map((m) => ({ messageId: m.messageId, conversationId: m.conversationId, starredAt: now }));
  if (added.length === 0) return;
  useStars.setState({
    byId: { ...current, ...Object.fromEntries(added.map((e) => [e.messageId, e])) },
  });
  void repo?.add(added).catch(() => undefined);
}

/** Forgets stars whose message turned out to be gone. */
export function dropStars(messageIds: readonly string[]): void {
  forget(messageIds);
}

export function isStarred(messageId: string): boolean {
  return useStars.getState().byId[messageId] !== undefined;
}

/** The starred message IDs of one chat, now. */
export function starredIn(conversationId: string): string[] {
  return Object.values(useStars.getState().byId)
    .filter((e) => e.conversationId === conversationId)
    .map((e) => e.messageId);
}

/** Every star, or one chat's, as the screens show them. */
export function useStarred(conversationId?: string): StarredEntry[] {
  const byId = useStars((state) => state.byId);
  return useMemo(
    () => Object.values(byId).filter((e) => !conversationId || e.conversationId === conversationId),
    [byId, conversationId],
  );
}
