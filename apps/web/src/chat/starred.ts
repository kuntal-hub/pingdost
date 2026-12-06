// Starred messages in this browser (CHANGES 2026-12-06): message and chat IDs only, in
// localStorage like the appearance prefs, shared by every tab through the `storage` event. They
// never leave the browser. A star whose message is gone is dropped when a Starred list reads it,
// and at once for messages deleted or cleared here.
import { useMemo } from 'react';
import { create } from 'zustand';

import { starrable, type StarredEntry } from '@pingdost/chat-core';
import type { MessageRecord } from '@pingdost/message-engine';

const KEY = 'pingdost.starred';

function isEntry(value: unknown): value is StarredEntry {
  const e = value as Partial<StarredEntry> | null;
  return (
    typeof e?.messageId === 'string' &&
    typeof e.conversationId === 'string' &&
    typeof e.starredAt === 'number'
  );
}

function read(): Record<string, StarredEntry> {
  try {
    const raw = window.localStorage.getItem(KEY);
    const list: unknown = raw === null ? [] : JSON.parse(raw);
    return Object.fromEntries(
      (Array.isArray(list) ? list : []).filter(isEntry).map((e) => [e.messageId, e]),
    );
  } catch {
    return {};
  }
}

function write(byId: Record<string, StarredEntry>): void {
  try {
    const list = Object.values(byId);
    if (list.length === 0) window.localStorage.removeItem(KEY);
    else window.localStorage.setItem(KEY, JSON.stringify(list));
  } catch {
    // A private window or blocked storage: stars last until the tab closes.
  }
}

interface StarsState {
  byId: Readonly<Record<string, StarredEntry>>;
}

export const useStars = create<StarsState>()(() => ({
  byId: typeof window === 'undefined' ? {} : read(),
}));

// Another tab starred or unstarred something.
if (typeof window !== 'undefined') {
  window.addEventListener('storage', (event) => {
    if (event.key === KEY || event.key === null) useStars.setState({ byId: read() });
  });
}

function save(byId: Record<string, StarredEntry>): void {
  useStars.setState({ byId });
  write(byId);
}

/** Stars or unstars these messages (notices and deleted ones are skipped). */
export function setStarred(
  messages: readonly MessageRecord[],
  on: boolean,
  now = Date.now(),
): void {
  const byId = { ...useStars.getState().byId };
  let changed = false;
  for (const m of messages) {
    if (on && starrable(m) && !byId[m.messageId]) {
      byId[m.messageId] = {
        messageId: m.messageId,
        conversationId: m.conversationId,
        starredAt: now,
      };
      changed = true;
    } else if (!on && byId[m.messageId]) {
      delete byId[m.messageId];
      changed = true;
    }
  }
  if (changed) save(byId);
}

/** Forgets the stars of messages that are gone. */
export function dropStars(messageIds: readonly string[]): void {
  const byId = { ...useStars.getState().byId };
  const known = messageIds.filter((id) => byId[id] !== undefined);
  if (known.length === 0) return;
  for (const id of known) delete byId[id];
  save(byId);
}

/** The starred message IDs of one chat, now. */
export function starredIn(conversationId: string): string[] {
  return Object.values(useStars.getState().byId)
    .filter((e) => e.conversationId === conversationId)
    .map((e) => e.messageId);
}

/** Every star, or one chat's. */
export function useStarred(conversationId?: string): StarredEntry[] {
  const byId = useStars((state) => state.byId);
  return useMemo(
    () => Object.values(byId).filter((e) => !conversationId || e.conversationId === conversationId),
    [byId, conversationId],
  );
}
