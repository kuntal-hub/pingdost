// Starred messages (CHANGES 2026-12-06), the same on the phone and the web: which messages can be
// starred, what the Star button does for a selection, the order of the Starred list, and the
// words of Clear chat. Stars are kept on each device only (like "delete for me"); they never
// leave it.
import type { MessageRecord } from '@pingdost/message-engine';

/** A starred message, as each app stores it. */
export interface StarredEntry {
  messageId: string;
  conversationId: string;
  starredAt: number;
}

/** Notices and deleted messages have nothing to keep. */
export function starrable(message: MessageRecord): boolean {
  return message.kind !== 'system' && message.kind !== 'deleted';
}

/**
 * What the Star button does for these messages: unstar when every one is starred already,
 * otherwise star the rest. `null` when none can be starred.
 */
export function starAction(
  messages: readonly MessageRecord[],
  isStarred: (messageId: string) => boolean,
): 'star' | 'unstar' | null {
  const candidates = messages.filter(starrable);
  if (candidates.length === 0) return null;
  return candidates.every((m) => isStarred(m.messageId)) ? 'unstar' : 'star';
}

/** The Starred list: messages still here and starrable, newest first. */
export function starredList(messages: readonly (MessageRecord | undefined)[]): MessageRecord[] {
  return messages
    .filter((m): m is MessageRecord => m !== undefined && starrable(m))
    .sort((a, b) => b.sortAt - a.sortAt || (a.messageId < b.messageId ? 1 : -1));
}

/** Stars whose message is gone (deleted, cleared or its chat deleted). */
export function staleStars(
  entries: readonly StarredEntry[],
  messages: readonly (MessageRecord | undefined)[],
): string[] {
  return entries.filter((_, i) => !messages[i] || !starrable(messages[i])).map((e) => e.messageId);
}

/** The notice after starring or unstarring. */
export function starNotice(action: 'star' | 'unstar', count: number): string {
  if (action === 'star') return count === 1 ? 'Message starred' : `${count} messages starred`;
  return count === 1 ? 'Star removed' : `Stars removed from ${count} messages`;
}

/** The Clear chat question; `starred` is how many of the chat's messages are starred. */
export function clearChatPrompt(
  starred: number,
  device: 'phone' | 'browser',
): { title: string; message: string; askKeep: boolean } {
  const base = `Every message and file in this chat is removed from this ${device}. The chat stays in your list, and the other people keep their copies.`;
  if (starred === 0) return { title: 'Clear this chat?', message: base, askKeep: false };
  return {
    title: 'Clear this chat?',
    message: `${base}\n\nAlso delete ${starred === 1 ? 'the starred message' : `the ${starred} starred messages`}?`,
    askKeep: true,
  };
}
