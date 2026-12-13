// What a local message notification says (Phase 12, ADR 0015). The push itself carried nothing:
// the phone fetched and decrypted the message, and builds this text on the device. Pure, so it
// is unit-tested in Node.
import { z } from 'zod';

import type { ConversationRecord, MessageRecord } from '@pingdost/message-engine';

import { attachmentText, gameCardText } from '../engine/labels';

/** Settings → Notifications; local to this phone. */
export const NotificationPrefsSchema = z.object({
  /** Show the message text; when off, "New message". */
  showPreviews: z.boolean(),
  /** Show "PingDost" instead of the sender's name. */
  hideSender: z.boolean(),
  /** The user dismissed the "turn on notifications" card. */
  promptDismissed: z.boolean(),
  /** Circle settings: notify a new circle request (on unless turned off; older saves lack it). */
  circleRequests: z.boolean().default(true),
  /** Circle settings: notify that someone accepted this user's request. */
  circleAccepted: z.boolean().default(true),
});
export type NotificationPrefs = z.infer<typeof NotificationPrefsSchema>;

export const DEFAULT_NOTIFICATION_PREFS: NotificationPrefs = {
  showPreviews: true,
  hideSender: false,
  promptDismissed: false,
  circleRequests: true,
  circleAccepted: true,
};

const PREVIEW_MAX = 200;

/** Whether a received message gets a notification. */
export function shouldNotify(input: {
  message: Pick<MessageRecord, 'direction' | 'readAt' | 'kind'>;
  conversation: Pick<ConversationRecord, 'mutedUntil'> | undefined;
  /** The app is on screen: the chat list and the open chat show it instead. */
  appActive: boolean;
  now: number;
}): boolean {
  const { message, conversation, appActive, now } = input;
  if (appActive || message.direction !== 'in' || message.readAt !== null) return false;
  if (message.kind === 'deleted' || message.kind === 'system') return false;
  const mutedUntil = conversation?.mutedUntil ?? null;
  return mutedUntil === null || mutedUntil <= now;
}

/**
 * The title and text for the newest unread message of a chat. In a group the title is the
 * group's name and the text names the sender.
 */
export function notificationContent(input: {
  senderName: string;
  groupName?: string;
  message: Pick<MessageRecord, 'kind' | 'body'> & { attachment?: MessageRecord['attachment'] };
  unreadCount: number;
  prefs: Pick<NotificationPrefs, 'showPreviews' | 'hideSender'>;
}): { title: string; body: string } {
  const { senderName, groupName, message, unreadCount, prefs } = input;
  const title = prefs.hideSender ? 'PingDost' : (groupName ?? senderName);
  if (!prefs.showPreviews) {
    return { title, body: unreadCount > 1 ? `${unreadCount} new messages` : 'New message' };
  }
  let text =
    message.kind === 'text'
      ? truncate(message.body.replace(/\s+/g, ' ').trim(), PREVIEW_MAX)
      : message.kind === 'attachment'
        ? truncate(
            attachmentText({ body: message.body, attachment: message.attachment ?? null }),
            PREVIEW_MAX,
          )
        : message.kind === 'game'
          ? `Invited you to play ${gameCardText(message)}`
          : 'New message (update PingDost to read it)';
  if (groupName !== undefined && !prefs.hideSender) text = `${senderName}: ${text}`;
  return { title, body: unreadCount > 1 ? `${text} · ${unreadCount} new messages` : text };
}

/**
 * iOS (ADR 0032): whether a shown notification is the server's constant "New message" or
 * "Incoming call" alert. Only our server sends this app remote notifications, so any notification
 * with a push trigger is one. The app removes them once it has fetched (it shows its own then).
 */
export function isServerNotice(notification: { request: { trigger: unknown } }): boolean {
  const trigger = notification.request.trigger;
  return (
    typeof trigger === 'object' &&
    trigger !== null &&
    (trigger as { type?: unknown }).type === 'push'
  );
}

/** The app's `aps-environment` (app.config.js `extra.apsEnvironment`) as APNs names it. */
export function apnsEnvironment(extra: unknown): 'sandbox' | 'production' {
  const value =
    typeof extra === 'object' && extra !== null
      ? (extra as { apsEnvironment?: unknown }).apsEnvironment
      : undefined;
  return value === 'production' ? 'production' : 'sandbox';
}

function truncate(text: string, max: number): string {
  const chars = Array.from(text);
  return chars.length <= max ? text : `${chars.slice(0, max - 1).join('')}…`;
}
